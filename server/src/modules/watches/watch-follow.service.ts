import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type {
  BookRequestMediaKind,
  FollowSeriesPayload,
  MonitorVolumePayload,
  SeriesVolumeRow,
  UpdateWatchPayload,
  Watch,
  WatchEvent,
  WatchTrack,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { SeriesViewService } from '../series-catalog/series-view.service';
import { countsTowardComplete } from '../series-catalog/series-state';
import { nextSearchAt, stateFromDate } from './watch-steps';
import { WatchesRepository, type TrackRow, type WatchRow } from './watches.repository';

const HAVE = new Set(['owned', 'covered']);
const UPCOMING = new Set(['dated', 'announced']);

/** The formats of a volume a follow still wants: asked for, and not on the shelf. */
export function missingFormats(row: SeriesVolumeRow, formats: BookRequestMediaKind[]): BookRequestMediaKind[] {
  return formats.filter((format) => !HAVE.has((format === 'ebook' ? row.ebook : row.audiobook).state));
}

/**
 * The volumes a series follow makes book watches for: every counted volume still missing a wanted
 * format when the follow covers missing volumes, else only the ones not out yet.
 */
export function volumesToWatch(rows: SeriesVolumeRow[], formats: BookRequestMediaKind[], includeMissing: boolean): SeriesVolumeRow[] {
  return rows.filter((row) => {
    if (row.id <= 0 || !countsTowardComplete(row)) return false;
    const missing = missingFormats(row, formats);
    if (missing.length === 0) return false;
    if (includeMissing) return true;
    return missing.some((format) => UPCOMING.has((format === 'ebook' ? row.ebook : row.audiobook).state));
  });
}

/** Following series and monitoring volumes: one model, a follow making a book watch per volume. */
@Injectable()
export class WatchFollowService {
  now = () => new Date();

  constructor(
    private readonly repository: WatchesRepository,
    private readonly view: SeriesViewService,
  ) {}

  async followSeries(seriesId: number, dto: FollowSeriesPayload, user: RequestUser): Promise<Watch> {
    this.assertFormats(dto.formats);
    const timeline = await this.view.timeline(seriesId, user);
    const existing = await this.repository.activeSeriesFollow(user.id, seriesId);
    if (existing) return this.update(existing.id, dto, user);
    const watchId = await this.repository.create(
      {
        userId: user.id,
        kind: 'series',
        seriesId,
        title: timeline.name,
        authorName: timeline.authors[0] ?? null,
        formats: dto.formats,
        scope: dto.scope,
        includeMissing: dto.includeMissing,
        alertBelowWish: dto.alertBelowWish ?? false,
        language: dto.language ?? null,
        cutoffTiers: dto.cutoffTiers ?? {},
        patienceDays: dto.patienceDays ?? null,
      },
      [],
    );
    const watch = (await this.repository.find(watchId))!;
    await this.syncSeries(watch, timeline.volumes);
    return this.present(watch);
  }

  /** Makes the book watches a follow is missing, with the follow's settings. Returns the volumes that got one, for "new book" alerts. */
  async syncSeries(follow: WatchRow, rows: SeriesVolumeRow[]): Promise<SeriesVolumeRow[]> {
    const made: SeriesVolumeRow[] = [];
    for (const row of volumesToWatch(rows, follow.formats, follow.includeMissing)) {
      if (await this.repository.activeVolumeWatch(follow.userId, row.id)) continue;
      await this.createVolumeWatch(follow.userId, row, missingFormats(row, follow.formats), {
        parentId: follow.id,
        scope: follow.scope,
        alertBelowWish: follow.alertBelowWish,
        language: follow.language,
        cutoffTiers: follow.cutoffTiers,
        patienceDays: follow.patienceDays,
        seriesId: follow.seriesId,
        authorName: follow.authorName,
      });
      made.push(row);
    }
    return made;
  }

  async monitorVolume(seriesId: number, volumeId: number, dto: MonitorVolumePayload, user: RequestUser): Promise<Watch> {
    this.assertFormats(dto.formats);
    const timeline = await this.view.timeline(seriesId, user);
    const row = timeline.volumes.find((volume) => volume.id === volumeId);
    if (!row || row.id <= 0) throw new NotFoundException('Volume not found');
    const existing = await this.repository.activeVolumeWatch(user.id, volumeId);
    if (existing) return this.present(existing);
    // A format already on the shelf is watched for a better edition: its track starts at
    // `owned_below` and the daily pass settles it against the wish.
    const id = await this.createVolumeWatch(user.id, row, dto.formats, {
      parentId: null,
      scope: dto.scope,
      alertBelowWish: dto.alertBelowWish ?? false,
      language: null,
      cutoffTiers: dto.cutoffTiers ?? {},
      patienceDays: dto.patienceDays ?? null,
      seriesId,
      authorName: timeline.authors[0] ?? null,
    });
    return this.present((await this.repository.find(id))!);
  }

  async list(user: RequestUser): Promise<Watch[]> {
    const rows = await this.repository.listForUser(user.id);
    return this.presentMany(rows);
  }

  async get(watchId: number, user: RequestUser): Promise<Watch> {
    return this.present(await this.owned(watchId, user));
  }

  /**
   * Changes a follow or a watch. A follow passes its scope, alert switch, tiers and pause on to
   * every book watch it made, adds tracks for a format it now wants and stops the ones it no longer
   * does, then makes book watches for volumes it now covers.
   */
  async update(watchId: number, dto: UpdateWatchPayload, user: RequestUser): Promise<Watch> {
    const watch = await this.owned(watchId, user);
    if (dto.formats) this.assertFormats(dto.formats);
    const cutoffTiers = dto.cutoffTiers ? { ...watch.cutoffTiers, ...dto.cutoffTiers } : watch.cutoffTiers;
    await this.repository.update(watchId, {
      ...(dto.formats ? { formats: dto.formats } : {}),
      ...(dto.scope ? { scope: dto.scope } : {}),
      ...(dto.includeMissing !== undefined ? { includeMissing: dto.includeMissing } : {}),
      ...(dto.alertBelowWish !== undefined ? { alertBelowWish: dto.alertBelowWish } : {}),
      ...(dto.patienceDays !== undefined ? { patienceDays: dto.patienceDays } : {}),
      cutoffTiers,
    });
    const updated = (await this.repository.find(watchId))!;
    const books = watch.kind === 'book' ? [updated] : (await this.repository.children(watchId)).filter((child) => child.stoppedAt === null);
    const timeline = updated.seriesId !== null ? await this.view.timeline(updated.seriesId, user) : null;
    for (const book of books) {
      if (book.id !== watchId) {
        await this.repository.update(book.id, {
          scope: updated.scope,
          alertBelowWish: updated.alertBelowWish,
          patienceDays: updated.patienceDays,
          cutoffTiers,
          ...(dto.formats ? { formats: dto.formats } : {}),
        });
      }
      const row = timeline?.volumes.find((volume) => volume.id === book.volumeId) ?? null;
      await this.applyToTracks(book.id, dto, cutoffTiers, dto.formats && row ? missingFormats(row, dto.formats) : null, row);
    }
    if (updated.kind === 'series' && timeline) await this.syncSeries(updated, timeline.volumes);
    return this.present(updated);
  }

  /** Tiers and pause onto each track; with `formats`, a track for each newly wanted format and stopped tracks for the dropped ones. */
  private async applyToTracks(
    watchId: number,
    dto: UpdateWatchPayload,
    cutoffTiers: Partial<Record<BookRequestMediaKind, number | null>>,
    formats: BookRequestMediaKind[] | null,
    row: SeriesVolumeRow | null,
  ): Promise<void> {
    const tracks = await this.repository.tracksOf([watchId]);
    for (const track of tracks) {
      const dropped = formats !== null && !formats.includes(track.mediaKind) && track.state !== 'owned';
      await this.repository.updateTrack(track.id, {
        cutoffTier: cutoffTiers[track.mediaKind] ?? null,
        patienceSteps: 0,
        ...(dto.pausedUntil !== undefined ? { pausedUntil: dto.pausedUntil ? new Date(dto.pausedUntil) : null } : {}),
        ...(dropped ? { state: 'stopped' as const } : {}),
        ...(formats?.includes(track.mediaKind) && track.state === 'stopped' ? { state: 'announced' as const, nextSearchAt: this.now() } : {}),
      });
    }
    if (formats && row) {
      for (const kind of formats.filter((format) => !tracks.some((track) => track.mediaKind === format))) {
        await this.repository.addTrack(watchId, this.newTrack(row, kind, cutoffTiers));
      }
    }
  }

  async stop(watchId: number, user: RequestUser): Promise<void> {
    await this.owned(watchId, user);
    await this.repository.stop(watchId);
  }

  async events(watchId: number, user: RequestUser): Promise<WatchEvent[]> {
    await this.owned(watchId, user);
    return (await this.repository.events(watchId)).map((event) => ({
      id: event.id,
      kind: event.kind,
      createdAt: event.createdAt.toISOString(),
      payload: event.payload,
    }));
  }

  private async createVolumeWatch(
    userId: number,
    row: SeriesVolumeRow,
    formats: BookRequestMediaKind[],
    options: {
      parentId: number | null;
      scope: WatchRow['scope'];
      alertBelowWish: boolean;
      language: string | null;
      cutoffTiers: Partial<Record<BookRequestMediaKind, number | null>> | undefined;
      patienceDays: number | null;
      seriesId: number | null;
      authorName: string | null;
    },
  ): Promise<number> {
    const cutoffTiers = options.cutoffTiers ?? {};
    return this.repository.create(
      {
        userId,
        kind: 'book',
        parentId: options.parentId,
        seriesId: options.seriesId,
        volumeId: row.id,
        title: row.title,
        authorName: options.authorName,
        formats,
        scope: options.scope,
        alertBelowWish: options.alertBelowWish,
        language: options.language,
        cutoffTiers,
        patienceDays: options.patienceDays,
      },
      formats.map((mediaKind) => this.newTrack(row, mediaKind, cutoffTiers)),
    );
  }

  /** A track as the volume stands: out, dated or announced, with its first search planned. */
  private newTrack(row: SeriesVolumeRow, mediaKind: BookRequestMediaKind, cutoffTiers: Partial<Record<BookRequestMediaKind, number | null>>) {
    const now = this.now();
    const today = now.toISOString().slice(0, 10);
    const releaseDate = mediaKind === 'audiobook' ? (row.audioReleaseDate ?? row.releaseDate) : row.releaseDate;
    const chip = mediaKind === 'ebook' ? row.ebook : row.audiobook;
    if (HAVE.has(chip.state) && chip.bookId !== null) {
      return {
        mediaKind,
        state: 'owned_below' as const,
        releaseDate,
        cutoffTier: cutoffTiers[mediaKind] ?? null,
        upgradeFromBookId: chip.bookId,
        nextSearchAt: now,
      };
    }
    const state = chip.state === 'out' ? ('released' as const) : stateFromDate(releaseDate, today);
    return {
      mediaKind,
      state,
      releaseDate,
      cutoffTier: cutoffTiers[mediaKind] ?? null,
      nextSearchAt: nextSearchAt(state === 'released' ? (releaseDate ?? today) : releaseDate, now),
    };
  }

  private async owned(watchId: number, user: RequestUser): Promise<WatchRow> {
    const watch = await this.repository.find(watchId);
    if (!watch || watch.userId !== user.id || watch.stoppedAt) throw new NotFoundException('Watch not found');
    return watch;
  }

  private assertFormats(formats: BookRequestMediaKind[]): void {
    if (formats.length === 0) throw new BadRequestException('Pick at least one format');
  }

  private async present(watch: WatchRow): Promise<Watch> {
    return (await this.presentMany([watch]))[0]!;
  }

  private async presentMany(rows: WatchRow[]): Promise<Watch[]> {
    const tracks = await this.repository.tracksOf(rows.map((row) => row.id));
    const statuses = await this.repository.requestStatuses(tracks.map((track) => track.requestId).filter((id): id is number => id !== null));
    const children = new Map<number, number>();
    for (const row of rows) if (row.parentId !== null) children.set(row.parentId, (children.get(row.parentId) ?? 0) + 1);
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      title: row.title,
      authorName: row.authorName,
      seriesId: row.seriesId,
      volumeId: row.volumeId,
      parentId: row.parentId,
      formats: row.formats,
      scope: row.scope,
      includeMissing: row.includeMissing,
      alertBelowWish: row.alertBelowWish,
      language: row.language,
      patienceDays: row.patienceDays,
      cutoffTiers: row.cutoffTiers,
      authorSlug: row.authorSlug,
      releaseDate: row.releaseDate,
      audioReleaseDate: row.audioReleaseDate,
      hardcoverSlug: row.hardcoverSlug,
      createdAt: row.createdAt.toISOString(),
      tracks: tracks.filter((track) => track.watchId === row.id).map((track) => this.presentTrack(track, statuses)),
      children: children.get(row.id) ?? 0,
    }));
  }

  private presentTrack(track: TrackRow, statuses: Map<number, { status: string }>): WatchTrack {
    return {
      id: track.id,
      mediaKind: track.mediaKind,
      state: track.state,
      cutoffTier: track.cutoffTier,
      releaseDate: track.releaseDate,
      lastSearchedAt: track.lastSearchedAt?.toISOString() ?? null,
      nextSearchAt: track.nextSearchAt?.toISOString() ?? null,
      requestId: track.requestId,
      requestStatus: track.requestId !== null ? ((statuses.get(track.requestId)?.status ?? null) as WatchTrack['requestStatus']) : null,
      satisfiedBookId: track.satisfiedBookId,
      upgradeFromBookId: track.upgradeFromBookId,
      pausedUntil: track.pausedUntil?.toISOString() ?? null,
    };
  }
}
