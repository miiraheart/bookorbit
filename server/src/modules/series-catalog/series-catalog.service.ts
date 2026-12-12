import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { NotificationType, Permission, type SeriesRefreshResult } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { ProviderConfigService } from '../metadata-preferences/provider-config.service';
import { NotificationService } from '../notification/notification.service';
import { HardcoverSeriesClient, type HardcoverSeriesRecord } from './hardcover-series.client';
import { mapSeries } from './hardcover-series.mapper';
import { SeriesCatalogRepository, type SeriesRow } from './series-catalog.repository';
import { matchBooks, pickHardcoverSeries } from './series-match';

/** Series asked for per Hardcover call. */
const SERIES_PER_CALL = 20;
/** How often a refused key is reported, at most. */
const TOKEN_ALERT_MS = 24 * 60 * 60_000;

/**
 * Keeps each series' volumes in step with Hardcover: links a series to its Hardcover id from its
 * books' ISBNs (or the name, when that is unambiguous), writes every volume including the ones not
 * out yet, and ties library books to volumes, asking a person when the proof is weak.
 */
@Injectable()
export class SeriesCatalogService {
  private readonly logger = new Logger(SeriesCatalogService.name);
  private lastTokenAlert = 0;

  constructor(
    private readonly repository: SeriesCatalogRepository,
    private readonly client: HardcoverSeriesClient,
    private readonly providerConfig: ProviderConfigService,
    private readonly notifications: NotificationService,
  ) {}

  async refresh(seriesId: number): Promise<SeriesRefreshResult> {
    const series = await this.repository.findSeries(seriesId);
    if (!series) throw new NotFoundException('Series not found');
    const [result] = await this.refreshMany([series]);
    return result!;
  }

  /** Several series at once: links first, then one volumes call per batch. */
  async refreshMany(series: SeriesRow[]): Promise<SeriesRefreshResult[]> {
    const apiKey = await this.apiKey();
    if (!apiKey) return series.map((row) => this.empty(row.id, 'provider_disabled'));

    const linked = new Map<number, number>();
    const results = new Map<number, SeriesRefreshResult>();
    for (const row of series) {
      const outcome = row.hardcoverSeriesId ? { id: row.hardcoverSeriesId } : await this.link(row, apiKey);
      if ('reason' in outcome) results.set(row.id, this.empty(row.id, outcome.reason));
      else linked.set(row.id, outcome.id);
      if ('reason' in outcome && outcome.reason === 'unauthorized')
        return series.map((entry) => results.get(entry.id) ?? this.empty(entry.id, 'unauthorized'));
    }

    const ids = [...new Set(linked.values())];
    const records = new Map<number, HardcoverSeriesRecord>();
    for (let index = 0; index < ids.length; index += SERIES_PER_CALL) {
      const answer = await this.client.seriesVolumes(ids.slice(index, index + SERIES_PER_CALL), apiKey);
      if (!answer.ok) {
        if (answer.reason === 'unauthorized') await this.tokenRefused();
        break;
      }
      for (const record of answer.value) records.set(record.id, record);
    }

    for (const row of series) {
      const hardcoverId = linked.get(row.id);
      if (hardcoverId === undefined) continue;
      const record = records.get(hardcoverId);
      if (!record) {
        results.set(row.id, this.empty(row.id, 'not_fetched'));
        continue;
      }
      results.set(row.id, await this.apply(row, record, apiKey));
    }
    return series.map((row) => results.get(row.id) ?? this.empty(row.id, 'not_fetched'));
  }

  /** Ties unlinked library books to the stored volumes again, without asking Hardcover. */
  async rematch(seriesId: number, hardcoverPositions = new Map<number, number>()): Promise<{ matched: number; queued: number }> {
    const [members, volumes, links, rejected] = await Promise.all([
      this.repository.findMembers(seriesId),
      this.repository.findVolumes(seriesId),
      this.repository.findLinks(seriesId),
      this.repository.rejectedPairs(seriesId),
    ]);
    const linkedBooks = new Set(links.map((link) => link.bookId));
    const visible = volumes.filter((volume) => !volume.hidden);
    let matched = 0;
    let queued = 0;
    for (const decision of matchBooks(members, visible, hardcoverPositions, linkedBooks)) {
      if (rejected.has(`${decision.volumeId}:${decision.bookId}`)) continue;
      if (decision.kind === 'link') {
        await this.repository.link(decision.volumeId, decision.bookId, 'auto', decision.matchedBy);
        matched += 1;
      } else if (await this.repository.queue(decision.volumeId, decision.bookId, decision.score, decision.reason)) {
        queued += 1;
      }
    }
    return { matched, queued };
  }

  /**
   * Hardcover's own word on where her copies sit: each library book's edition (by ISBN or Hardcover
   * slug) placed in this series. Her copies are often editions in another language than the one
   * Hardcover shows for a position, so this ties them where titles cannot.
   */
  private async positionsOnHardcover(seriesId: number, hardcoverSeriesId: number, apiKey: string): Promise<Map<number, number>> {
    const members = await this.repository.findMembers(seriesId);
    const isbns = [...new Set(members.map((member) => member.isbn13).filter((value): value is string => !!value))].slice(0, 300);
    const slugs = [...new Set(members.map((member) => member.hardcoverSlug).filter((value): value is string => !!value))].slice(0, 100);
    const positions = new Map<number, number>();
    if (isbns.length === 0 && slugs.length === 0) return positions;
    const answer = await this.client.memberships(isbns, slugs, apiKey);
    if (!answer.ok) return positions;
    for (const membership of answer.value) {
      if (membership.seriesId !== hardcoverSeriesId || membership.position === null) continue;
      for (const member of members) {
        const same = (membership.isbn13 && member.isbn13 === membership.isbn13) || (membership.slug && member.hardcoverSlug === membership.slug);
        if (same && !positions.has(member.bookId)) positions.set(member.bookId, membership.position);
      }
    }
    return positions;
  }

  private async apply(row: SeriesRow, record: HardcoverSeriesRecord, apiKey: string): Promise<SeriesRefreshResult> {
    const draft = mapSeries(record);
    const added = await this.repository.applyDrafts(row.id, draft.volumes);
    await this.repository.updateSeries(row.id, {
      hardcoverSeriesId: draft.hardcoverSeriesId,
      catalogAuthors: draft.authors,
      catalogCheckedAt: new Date(),
      ...(row.completedPinned ? {} : { isCompleted: draft.isCompleted }),
    });
    const { matched, queued } = await this.rematch(row.id, await this.positionsOnHardcover(row.id, draft.hardcoverSeriesId, apiKey));
    this.logger.log(
      `[series_catalog.refresh] [end] seriesId=${row.id} hardcoverSeriesId=${draft.hardcoverSeriesId} volumes=${draft.volumes.length} added=${added} matched=${matched} queued=${queued} - series catalogue refreshed`,
    );
    return { seriesId: row.id, linked: true, volumes: draft.volumes.length, added, matched, queued, reason: null };
  }

  /** Finds the Hardcover series from the books' editions, else by name. A pinned link is never touched. */
  private async link(row: SeriesRow, apiKey: string): Promise<{ id: number } | { reason: string }> {
    if (row.hardcoverPinned) return { reason: 'unlinked_by_person' };
    const members = await this.repository.findMembers(row.id);
    const isbns = [...new Set(members.map((member) => member.isbn13).filter((value): value is string => !!value))].slice(0, 300);
    const slugs = [...new Set(members.map((member) => member.hardcoverSlug).filter((value): value is string => !!value))].slice(0, 100);
    const authors = [...new Set(members.flatMap((member) => member.authors))];

    let memberships: { seriesId: number; seriesName: string }[] = [];
    if (isbns.length > 0 || slugs.length > 0) {
      const answer = await this.client.memberships(isbns, slugs, apiKey);
      if (!answer.ok) {
        if (answer.reason === 'unauthorized') await this.tokenRefused();
        return { reason: answer.reason };
      }
      memberships = answer.value;
    }
    let hits: { id: number; name: string; authorName: string | null }[] = [];
    const fromBooks = pickHardcoverSeries(row.name, authors, memberships, []);
    if (fromBooks === null) {
      const answer = await this.client.searchSeries(row.name, apiKey);
      if (!answer.ok) {
        if (answer.reason === 'unauthorized') await this.tokenRefused();
        return { reason: answer.reason };
      }
      hits = answer.value;
    }
    const id = fromBooks ?? pickHardcoverSeries(row.name, authors, [], hits);
    if (id === null) {
      await this.repository.updateSeries(row.id, { catalogCheckedAt: new Date() });
      return { reason: 'no_match' };
    }
    return { id };
  }

  /** The Hardcover key from the metadata settings, or null when Hardcover is off. Never logged. */
  async apiKey(): Promise<string | null> {
    const { enabled, apiKey } = (await this.providerConfig.getConfig()).hardcover;
    return enabled && apiKey ? apiKey : null;
  }

  /** Says once a day that Hardcover refuses the key, to those who manage the instance. */
  async tokenRefused(): Promise<void> {
    if (Date.now() - this.lastTokenAlert < TOKEN_ALERT_MS) return;
    this.lastTokenAlert = Date.now();
    try {
      await this.notifications.notify({
        type: NotificationType.HardcoverTokenInvalid,
        title: 'Hardcover refused the API key',
        message: 'Series catalogues cannot be refreshed until a new Hardcover key is saved in the metadata settings.',
        actionUrl: '/settings?tab=metadata',
        scope: { kind: 'permission', permission: Permission.ManageMetadataConfig },
      });
    } catch (error) {
      this.logger.warn(
        `[series_catalog.token] [fail] error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - could not report the refused key`,
      );
    }
  }

  private empty(seriesId: number, reason: string): SeriesRefreshResult {
    return { seriesId, linked: false, volumes: 0, added: 0, matched: 0, queued: 0, reason };
  }

  assertDate(value: string | null | undefined): void {
    if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException('Dates are YYYY-MM-DD');
  }
}
