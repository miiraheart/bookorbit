import { Injectable, NotFoundException } from '@nestjs/common';
import {
  MY_SERIES_BUCKETS,
  type BookRequestMediaKind,
  type BookSeriesStrip,
  type MySeriesNext,
  type MySeriesResponse,
  type MySeriesRow,
  type SeriesTimeline,
  type SeriesVolumeRow,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { LibraryService } from '../library/library.service';
import { ReadAloudPairsRepository } from '../read-aloud-pairs/read-aloud-pairs.repository';
import { ReadBackfillService } from './read-backfill.service';
import { bucketOf } from './series-buckets';
import { SeriesCatalogRepository, type SeriesRow, type VolumeRow } from './series-catalog.repository';
import { SeriesFactsRepository, type MembershipFact } from './series-facts.repository';
import { SeriesOrdersRepository } from './series-orders.repository';
import { SeriesSettingsRepository } from './series-settings.repository';
import { mergeVolumeRows, seriesAuthors } from './my-series-groups';
import { buildVolumeRows, nextToRead, orderRows, progressOf, skippedOptional, type BookFacts, type ShelfFacts } from './series-state';

export interface SeriesComputed {
  series: SeriesRow;
  rows: SeriesVolumeRow[];
  lastActivityAt: Date | null;
}

/** A series not linked to a catalogue yet still shows what the library holds, one row per position. */
export function syntheticVolumes(seriesId: number, members: MembershipFact[]): { volumes: VolumeRow[]; links: Map<number, number[]> } {
  const byIndex = new Map<string, MembershipFact[]>();
  for (const member of members) {
    const key = member.seriesIndex ?? `book-${member.bookId}`;
    byIndex.set(key, [...(byIndex.get(key) ?? []), member]);
  }
  const volumes: VolumeRow[] = [];
  const links = new Map<number, number[]>();
  let synthetic = -1;
  for (const [key, group] of byIndex) {
    const position = key.startsWith('book-') ? null : Number(key);
    const id = -(seriesId * 10_000 + Math.abs(synthetic--));
    volumes.push({
      id,
      seriesId,
      position,
      label: position === null ? null : String(position),
      kind: position === null ? 'companion' : Number.isInteger(position) ? 'main' : 'novella',
      coversFrom: null,
      coversTo: null,
      title: group[0]!.title ?? '',
      coverUrl: null,
      releaseDate: null,
      audioReleaseDate: null,
      hardcoverBookId: null,
      hardcoverSlug: null,
      asin: null,
      isbn13: null,
      goodreadsId: null,
      narrators: [],
      source: 'manual',
      pinned: false,
      hidden: false,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    });
    links.set(
      id,
      group.map((member) => member.bookId),
    );
  }
  volumes.sort((a, b) => (a.position ?? 1e9) - (b.position ?? 1e9));
  return { volumes, links };
}

/**
 * Library series that are one Hardcover series, together: the one holding most of her copies first.
 * A series not linked to Hardcover stands alone.
 */
export function groupByCatalogue(computed: SeriesComputed[]): SeriesComputed[][] {
  const groups = new Map<string, SeriesComputed[]>();
  for (const entry of computed) {
    const key = entry.series.hardcoverSeriesId ? `hc:${entry.series.hardcoverSeriesId}` : `own:${entry.series.id}`;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const copies = (entry: SeriesComputed) => entry.rows.reduce((sum, row) => sum + row.bookIds.length, 0);
  return [...groups.values()].map((group) => [...group].sort((a, b) => copies(b) - copies(a) || a.series.id - b.series.id));
}

/**
 * The series screens: one series as a timeline, every series sorted into "My series" buckets, and
 * the strip on a book's page. Everything is computed from the catalogue and the reader's own data.
 */
@Injectable()
export class SeriesViewService {
  now = () => new Date();

  constructor(
    private readonly catalog: SeriesCatalogRepository,
    private readonly facts: SeriesFactsRepository,
    private readonly orders: SeriesOrdersRepository,
    private readonly libraries: LibraryService,
    private readonly pairs: ReadAloudPairsRepository,
    private readonly shelf: ReadBackfillService,
    private readonly settings: SeriesSettingsRepository,
  ) {}

  async timeline(seriesId: number, user: RequestUser, orderKey = 'series'): Promise<SeriesTimeline> {
    const [computed] = await this.compute(user, [seriesId]);
    const series = computed?.series ?? (await this.catalog.findSeries(seriesId));
    if (!series) throw new NotFoundException('Series not found');
    const rows = computed?.rows ?? [];
    const custom = await this.orders.list(user.id, seriesId);
    const customMatch = orderKey.startsWith('custom:') ? custom.find((order) => `custom:${order.id}` === orderKey) : undefined;
    const ordered = orderRows(rows, customMatch ? customMatch.volumeIds : orderKey === 'publication' ? 'publication' : 'series');
    const follows = await this.facts.follows(user.id);
    const follow = follows.series.get(seriesId);
    const pending = (await this.catalog.pendingMatches(seriesId)).length;
    const names = await this.facts.seriesNames([seriesId]);
    const siblings = series.hardcoverSeriesId
      ? (await this.catalog.findSeriesByHardcoverId(series.hardcoverSeriesId))
          .filter((entry) => entry.id !== seriesId)
          .map((entry) => ({ id: entry.id, name: entry.name }))
      : [];
    return {
      seriesId,
      name: series.name,
      authors: seriesAuthors(series.catalogAuthors, names.get(seriesId)?.authors ?? []),
      siblings,
      hardcoverSeriesId: series.hardcoverSeriesId,
      hardcoverUrl: series.hardcoverSeriesId ? `https://hardcover.app/id/series/${series.hardcoverSeriesId}` : null,
      isCompleted: series.isCompleted,
      lastCheckedAt: series.catalogCheckedAt?.toISOString() ?? null,
      totalOverride: series.totalOverride,
      progress: progressOf(rows, series.totalOverride),
      nextVolumeId: nextToRead(ordered)?.id ?? null,
      skippedVolumeIds: [...skippedOptional(ordered)],
      volumes: ordered,
      orders: [
        { key: 'series', name: 'series', custom: false },
        { key: 'publication', name: 'publication', custom: false },
        ...custom.map((order) => ({ key: `custom:${order.id}`, name: order.name, custom: true })),
      ],
      orderKey: customMatch ? orderKey : orderKey === 'publication' ? 'publication' : 'series',
      follow: follow ?? null,
      pendingMatches: pending,
    };
  }

  async mySeries(user: RequestUser): Promise<MySeriesResponse> {
    const computed = await this.compute(user);
    const follows = await this.facts.follows(user.id);
    const names = await this.facts.seriesNames(computed.map((entry) => entry.series.id));
    const { stalledDays } = await this.settings.get(user.id);
    const rows: MySeriesRow[] = groupByCatalogue(computed).map((group) => {
      const primary = group[0]!;
      const volumes = group.length > 1 ? mergeVolumeRows(group.map((entry) => entry.rows)) : primary.rows;
      const progress = progressOf(volumes, primary.series.totalOverride);
      const next = nextToRead(volumes);
      const activity = Math.max(0, ...group.map((entry) => entry.lastActivityAt?.getTime() ?? 0));
      const lastActivityAt = activity > 0 ? new Date(activity) : null;
      const owned = volumes.find((row) => row.bookIds.length > 0);
      return {
        seriesId: primary.series.id,
        seriesIds: group.map((entry) => entry.series.id),
        name: primary.series.name,
        authors: seriesAuthors(
          primary.series.catalogAuthors,
          group.flatMap((entry) => names.get(entry.series.id)?.authors ?? []),
        ),
        coverBookId: owned?.bookIds[0] ?? null,
        coverUrl: next?.coverUrl ?? volumes.find((row) => row.coverUrl)?.coverUrl ?? null,
        bucket: bucketOf({ rows: volumes, progress, next, isCompleted: primary.series.isCompleted, lastActivityAt, now: this.now(), stalledDays }),
        progress,
        next: next ? this.nextOf(next) : null,
        lastActivityAt: lastActivityAt?.toISOString() ?? null,
        followed: group.some((entry) => follows.series.has(entry.series.id)),
      };
    });
    rows.sort((a, b) => (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? '') || a.name.localeCompare(b.name));
    const counts = Object.fromEntries(
      MY_SERIES_BUCKETS.map((bucket) => [bucket, rows.filter((row) => row.bucket === bucket).length]),
    ) as MySeriesResponse['counts'];
    return { counts, rows };
  }

  async strip(bookId: number, user: RequestUser): Promise<BookSeriesStrip | null> {
    const libraryIds = await this.libraries.findAccessibleLibraryIds(user);
    const member = (await this.facts.memberships(libraryIds)).find((entry) => entry.bookId === bookId);
    if (!member) return null;
    const [computed] = await this.compute(user, [member.seriesId]);
    if (!computed) return null;
    const counted = computed.rows.filter((row) => !row.hidden && (row.kind === 'main' || row.kind === 'novella'));
    const current = counted.find((row) => row.bookIds.includes(bookId));
    const after = current ? counted.slice(counted.indexOf(current) + 1).find((row) => row.read !== 'read') : nextToRead(counted);
    return {
      seriesId: computed.series.id,
      name: computed.series.name,
      position: current?.label ?? member.seriesIndex,
      total: computed.series.totalOverride ?? counted.length,
      next: after ? this.nextOf(after) : null,
      nextState: after
        ? ['owned', 'covered'].includes(after.ebook.state)
          ? after.ebook.state
          : after.audiobook.state === 'owned'
            ? 'owned'
            : after.ebook.state
        : null,
      tiles: counted.map((row) => ({
        volumeId: row.id,
        label: row.label,
        title: row.title,
        owned: row.bookIds.length > 0 || row.ebook.state === 'covered',
        read: row.read,
        current: row === current,
      })),
    };
  }

  /** Every series the reader can see a book of (or only these), with its rows. */
  async compute(user: RequestUser, seriesIds?: number[]): Promise<SeriesComputed[]> {
    const libraryIds = await this.libraries.findAccessibleLibraryIds(user);
    const memberships = await this.facts.memberships(libraryIds, seriesIds);
    const ids = [...new Set(memberships.map((member) => member.seriesId))];
    if (ids.length === 0) return [];
    const [series, volumes, links, requests, follows, store, shelfItems] = await Promise.all([
      this.catalog.findSeriesMany(ids),
      this.catalog.findVolumesOfSeries(ids),
      this.catalog.findLinksOfSeries(ids),
      this.facts.liveRequests(user.id),
      this.facts.follows(user.id),
      this.pairs.read(),
      this.shelf.shelfItems(user.id),
    ]);
    const bookIds = [...new Set([...memberships.map((member) => member.bookId), ...links.map((link) => link.bookId)])];
    const allowed = new Set(libraryIds);
    const bookFacts = await this.facts.bookFacts(user.id, bookIds);
    const books = new Map<number, BookFacts>([...bookFacts].filter(([, fact]) => allowed.has(fact.libraryId)));
    const pairMap = new Map<number, number>(Object.entries(store.pairs).map(([audio, entry]) => [Number(audio), entry.ebookBookId]));
    const shelf: ShelfFacts[] = shelfItems.map((item) => ({
      title: item.title,
      goodreadsId: item.goodreadsId,
      isbn13: item.isbn13,
      shelves: item.shelves,
    }));
    const today = this.now().toISOString().slice(0, 10);
    const markedRead = await this.orders.readVolumes(
      user.id,
      volumes.map((volume) => volume.id),
    );

    return series.map((row) => {
      let own = volumes.filter((volume) => volume.seriesId === row.id);
      let linkMap = new Map<number, number[]>();
      for (const link of links.filter((entry) => entry.seriesId === row.id && books.has(entry.bookId))) {
        linkMap.set(link.volumeId, [...(linkMap.get(link.volumeId) ?? []), link.bookId]);
      }
      const members = memberships.filter((member) => member.seriesId === row.id && books.has(member.bookId));
      if (own.length === 0) ({ volumes: own, links: linkMap } = syntheticVolumes(row.id, members));
      const rows = buildVolumeRows({
        seriesName: row.name,
        volumes: own,
        links: linkMap,
        books,
        requests,
        shelf,
        pairs: pairMap,
        watches: follows.volumes,
        markedRead,
        today,
        totalOverride: row.totalOverride,
      });
      const activity = members
        .map((member) => books.get(member.bookId))
        .filter((fact) => fact && fact.status && fact.status !== 'unread' && fact.status !== 'want_to_read')
        .map((fact) => fact!.activityAt?.getTime() ?? 0);
      const last = activity.length ? Math.max(...activity) : 0;
      return { series: row, rows, lastActivityAt: last > 0 ? new Date(last) : null };
    });
  }

  private nextOf(row: SeriesVolumeRow): MySeriesNext {
    const formats: BookRequestMediaKind[] = [];
    if (row.ebook.state === 'owned' || row.ebook.state === 'covered') formats.push('ebook');
    if (row.audiobook.state === 'owned' || row.audiobook.state === 'covered') formats.push('audiobook');
    return {
      volumeId: row.id,
      position: row.position,
      hardcoverSlug: row.hardcoverSlug,
      isbn13: row.isbn13,
      label: row.label,
      title: row.title,
      bookId: row.ebook.bookId ?? row.audiobook.bookId ?? row.bookIds[0] ?? null,
      coverBookId: row.bookIds[0] ?? null,
      coverUrl: row.coverUrl,
      releaseDate: row.ebook.releaseDate ?? row.releaseDate,
      formats,
    };
  }
}
