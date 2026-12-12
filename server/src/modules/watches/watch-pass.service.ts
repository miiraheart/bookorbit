import { Injectable, Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { NotificationType, type SeriesVolumeRow } from '@bookorbit/types';

import { SystemCron } from '../../common/decorators/system-cron.decorator';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { AuthService } from '../auth/auth.service';
import { RequestAutomationSettingsService } from '../book-request/fulfillment/request-automation-settings.service';
import { IndexerSearchService } from '../book-request/indexers/indexer-search.service';
import { SeriesCatalogRepository } from '../series-catalog/series-catalog.repository';
import { SeriesCatalogService } from '../series-catalog/series-catalog.service';
import { SeriesViewService } from '../series-catalog/series-view.service';
import { AudnexusDatesClient } from './audnexus-dates.client';
import { AlertBatch, WatchAlertsService } from './watch-alerts';
import { WatchFollowService } from './watch-follow.service';
import { WatchAuthorService } from './watch-author.service';
import { WatchDownloadService } from './watch-download.service';
import { WatchUpgradeService } from './watch-upgrade.service';
import { dateChanged, judgeReleases, nextSearchAt, patienceCutoff, stateFromDate } from './watch-steps';
import { WatchesRepository, type TrackRow, type WatchRow } from './watches.repository';

const DAY = 24 * 60 * 60_000;
/** Series looked at in one daily pass, at most. */
const SERIES_PER_PASS = 200;
/** Source searches in one hourly tick, and in a day: every search hits every source. */
const SEARCHES_PER_TICK = 8;
const SEARCHES_PER_DAY = 120;

/** What a book watch is about: its series volume, or, for a book an author follow found, the watch itself. */
interface WatchedWork {
  id: number | null;
  title: string;
  label: string | null;
  position: number | null;
  isbn13: string | null;
  releaseDate: string | null;
  audioReleaseDate: string | null;
}

function label(row: SeriesVolumeRow): string {
  return row.label ? `#${row.label} ${row.title}` : row.title;
}

/**
 * The two passes behind Follow:
 * - daily, early: refresh the catalogues (followed series daily, the rest weekly, ended ones
 *   monthly), audio dates from Audnexus, new volumes for each follow, dates and "out today";
 * - hourly: look at the sources for followed books that are out, or start the download when the
 *   follow asked for that, and notice what landed in the library.
 */
@Injectable()
export class WatchPassService {
  private readonly logger = new Logger(WatchPassService.name);
  private running = false;
  now = () => new Date();

  constructor(
    private readonly repository: WatchesRepository,
    private readonly follow: WatchFollowService,
    private readonly view: SeriesViewService,
    private readonly catalog: SeriesCatalogService,
    private readonly catalogRepository: SeriesCatalogRepository,
    private readonly audnexus: AudnexusDatesClient,
    private readonly alerts: WatchAlertsService,
    private readonly auth: AuthService,
    private readonly downloads: WatchDownloadService,
    private readonly search: IndexerSearchService,
    private readonly automation: RequestAutomationSettingsService,
    private readonly upgrades: WatchUpgradeService,
    private readonly authors: WatchAuthorService,
  ) {}

  @SystemCron('0 4 * * *')
  async dailyPass(): Promise<void> {
    await this.exclusive('daily', () => this.metadataPass());
  }

  @SystemCron(CronExpression.EVERY_HOUR)
  async hourlyPass(): Promise<void> {
    await this.exclusive('hourly', () => this.sourcePass());
  }

  /** Catalogues, then every follow and book watch against them. */
  async metadataPass(): Promise<void> {
    const now = this.now();
    const follows = await this.repository.activeSeriesFollows();
    const followed = [...new Set(follows.map((follow) => follow.seriesId).filter((id): id is number => id !== null))];
    const due = [
      ...(await this.catalogRepository.seriesDue(new Date(now.getTime() - DAY / 2), SERIES_PER_PASS, followed)),
      ...(await this.catalogRepository.seriesDue(new Date(now.getTime() - 7 * DAY), SERIES_PER_PASS)),
    ];
    const seen = new Set<number>();
    const toRefresh = due.filter(
      (row) =>
        !seen.has(row.id) &&
        seen.add(row.id) &&
        (!row.isCompleted || !row.catalogCheckedAt || now.getTime() - row.catalogCheckedAt.getTime() > 30 * DAY),
    );
    for (let index = 0; index < toRefresh.length; index += 20) {
      try {
        await this.catalog.refreshMany(toRefresh.slice(index, index + 20));
      } catch (error) {
        // A throttled or failed refresh must not keep the follows and dates below from running.
        this.logger.warn(
          `[watches.daily] [fail] error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - catalogue refresh stopped early`,
        );
        break;
      }
    }
    try {
      await this.audioDates(followed, now);
    } catch (error) {
      this.logger.warn(
        `[watches.daily] [fail] error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - audio dates skipped`,
      );
    }

    const batch = new AlertBatch();
    for (const follow of follows) await this.syncFollow(follow, batch);
    const settings = await this.automation.get();
    try {
      await this.authors.syncAll(batch, settings.profiles);
    } catch (error) {
      this.logger.warn(
        `[watches.daily] [fail] error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - author follows skipped`,
      );
    }
    await this.datesAndReleases(batch, now, settings);
    const sent = await this.alerts.flush(batch);
    this.logger.log(`[watches.daily] [end] refreshed=${toRefresh.length} follows=${follows.length} alerts=${sent} - daily follow pass done`);
  }

  /** Sources for followed books that are out, downloads a follow asked for, and books that landed. */
  async sourcePass(): Promise<void> {
    const now = this.now();
    const batch = new AlertBatch();
    await this.downloads.followRequests(batch);
    const budget = Math.min(
      SEARCHES_PER_TICK,
      SEARCHES_PER_DAY - (await this.repository.countAllEvents('source_search', new Date(now.getTime() - DAY))),
    );
    if (budget > 0) {
      const settings = await this.automation.get();
      for (const { watch, track } of await this.repository.dueForSearch(now, budget)) {
        try {
          await this.lookFor(watch, track, settings, batch, now);
        } catch (error) {
          this.logger.warn(
            `[watches.source] [fail] trackId=${track.id} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - track skipped this pass`,
          );
          await this.repository.updateTrack(track.id, { nextSearchAt: nextSearchAt(track.releaseDate, now) });
        }
      }
    }
    await this.alerts.flush(batch);
  }

  private async syncFollow(follow: WatchRow, batch: AlertBatch): Promise<void> {
    if (follow.seriesId === null) return;
    const user = await this.auth.findActingUser(follow.userId);
    if (!user) return;
    const timeline = await this.view.timeline(follow.seriesId, user);
    const made = await this.follow.syncSeries(follow, timeline.volumes);
    for (const row of made) {
      if (!['dated', 'announced'].includes(row.ebook.state) && !['dated', 'announced'].includes(row.audiobook.state)) continue;
      batch.add({
        userId: follow.userId,
        group: `series:${follow.seriesId}`,
        type: NotificationType.WatchNewBook,
        line: row.releaseDate ? `${label(row)} (${row.releaseDate})` : label(row),
        dedupeKey: `new-book:${follow.id}:${row.id}`,
        watchId: follow.id,
        trackId: null,
        actionUrl: `/series/${follow.seriesId}`,
        title: (count) => (count === 1 ? `New book in ${timeline.name}` : `${count} new books in ${timeline.name}`),
        meta: { watchId: follow.id, seriesId: follow.seriesId, volumeId: row.id },
      });
    }
  }

  /** Dates from the catalogue onto each track: date set or moved, out today, and owned books. */
  private async datesAndReleases(
    batch: AlertBatch,
    now: Date,
    settings: Awaited<ReturnType<RequestAutomationSettingsService['get']>>,
  ): Promise<void> {
    const today = now.toISOString().slice(0, 10);
    const rows = await this.repository.liveBookWatches();
    const owned = await this.ownedFormats(rows.map(({ watch }) => watch));
    const volumes = new Map<number, WatchedWork | null>();
    for (const { watch, track } of rows) {
      const volume = await this.workOf(watch, volumes);
      if (!volume) continue;
      const ownedBy = watch.volumeId !== null ? owned.get(`${watch.userId}:${watch.volumeId}:${track.mediaKind}`) : undefined;
      if (ownedBy !== undefined && watch.volumeId !== null) {
        const tiers = settings.profiles[track.mediaKind] ?? [];
        const shelf = [...(await this.catalogRepository.findVolumeBookIds(watch.volumeId)), ...(ownedBy !== null ? [ownedBy] : [])];
        if (!(await this.upgrades.settleShelf(watch, track, shelf, tiers, batch, now)))
          await this.repository.updateTrack(track.id, { state: 'owned', satisfiedBookId: ownedBy });
        continue;
      }
      const date = track.mediaKind === 'audiobook' ? (volume.audioReleaseDate ?? volume.releaseDate) : volume.releaseDate;
      const group = watch.seriesId !== null ? `series:${watch.seriesId}` : `watch:${watch.id}`;
      const actionUrl = watch.seriesId !== null ? `/series/${watch.seriesId}` : '/following';
      const line = `${volume.label ? `#${volume.label} ` : ''}${volume.title} (${track.mediaKind})`;
      if (dateChanged(track.releaseDate, date) && date && date > today) {
        batch.add({
          userId: watch.userId,
          group,
          type: NotificationType.WatchDateChanged,
          line: `${line}: ${date}`,
          dedupeKey: `date:${track.id}:${date}`,
          watchId: watch.id,
          trackId: track.id,
          actionUrl,
          title: (count) => (count === 1 ? 'Release date set' : `${count} release dates set`),
          meta: { watchId: watch.id, releaseDate: date },
        });
      }
      const fromDate = stateFromDate(date, today);
      const searchable = ['announced', 'dated'].includes(track.state);
      // Out within the last few days: a pass that did not run on the day itself still says so, once.
      const recent = date !== null && date <= today && Date.parse(today) - Date.parse(date) <= 3 * DAY;
      if (searchable && fromDate === 'released' && recent) {
        batch.add({
          userId: watch.userId,
          group,
          type: NotificationType.WatchOutToday,
          line,
          dedupeKey: `out:${track.id}:${date}`,
          watchId: watch.id,
          trackId: track.id,
          actionUrl,
          title: (count) => (count === 1 ? 'Out now' : `${count} books out now`),
          meta: { watchId: watch.id, mediaKind: track.mediaKind },
        });
      }
      await this.repository.updateTrack(track.id, {
        releaseDate: date,
        ...(searchable ? { state: fromDate, nextSearchAt: nextSearchAt(date, now) } : {}),
      });
      if (['released', 'found_below_wish'].includes(track.state))
        await this.patience(watch, track, date, today, settings, batch, { group, actionUrl, line });
    }
  }

  /** Out long enough without the wish: the next tier down is accepted, and the sources are looked at again now. */
  private async patience(
    watch: WatchRow,
    track: TrackRow,
    date: string | null,
    today: string,
    settings: Awaited<ReturnType<RequestAutomationSettingsService['get']>>,
    batch: AlertBatch,
    where: { group: string; actionUrl: string; line: string },
  ): Promise<void> {
    const cutoff = patienceCutoff({
      patienceDays: watch.patienceDays,
      releaseDate: date,
      today,
      cutoffTier: track.cutoffTier,
      steps: track.patienceSteps,
      profileTiers: settings.profiles[track.mediaKind]?.length ?? 0,
    });
    if (cutoff === null) return;
    await this.repository.updateTrack(track.id, { cutoffTier: cutoff, patienceSteps: track.patienceSteps + 1, nextSearchAt: this.now() });
    batch.add({
      userId: watch.userId,
      group: where.group,
      type: NotificationType.WatchPatience,
      line: `${where.line}: tier ${cutoff}`,
      dedupeKey: `patience:${track.id}:${cutoff}`,
      watchId: watch.id,
      trackId: track.id,
      actionUrl: where.actionUrl,
      title: (count) => (count === 1 ? 'Waited long enough: a lower tier is accepted now' : `${count} books now accept a lower tier`),
      meta: { watchId: watch.id, mediaKind: track.mediaKind, cutoffTier: cutoff },
    });
  }

  private async workOf(watch: WatchRow, cache: Map<number, WatchedWork | null>): Promise<WatchedWork | null> {
    if (watch.volumeId === null) {
      if (watch.hardcoverBookId === null) return null;
      return {
        id: null,
        title: watch.title,
        label: null,
        position: null,
        isbn13: watch.isbn13,
        releaseDate: watch.releaseDate,
        audioReleaseDate: watch.audioReleaseDate,
      };
    }
    if (!cache.has(watch.volumeId)) cache.set(watch.volumeId, await this.catalogRepository.findVolume(watch.volumeId));
    return cache.get(watch.volumeId) ?? null;
  }

  /** Which watched volumes are already on the shelf in a format, by reader, volume and format, read from each series once. */
  private async ownedFormats(watches: WatchRow[]): Promise<Map<string, number | null>> {
    const owned = new Map<string, number | null>();
    const groups = new Map<string, { userId: number; seriesId: number }>();
    for (const watch of watches)
      if (watch.seriesId !== null) groups.set(`${watch.userId}:${watch.seriesId}`, { userId: watch.userId, seriesId: watch.seriesId });
    for (const { userId, seriesId } of groups.values()) {
      const user = await this.auth.findActingUser(userId);
      if (!user) continue;
      const timeline = await this.view.timeline(seriesId, user).catch(() => null);
      for (const row of timeline?.volumes ?? []) {
        for (const kind of ['ebook', 'audiobook'] as const) {
          const chip = kind === 'ebook' ? row.ebook : row.audiobook;
          if (chip.state === 'owned' || chip.state === 'covered') owned.set(`${userId}:${row.id}:${kind}`, chip.bookId);
        }
      }
    }
    return owned;
  }

  /** Audiobook release dates and narrators from Audnexus, for followed series' volumes near their date or without one. */
  private async audioDates(seriesIds: number[], now: Date): Promise<void> {
    const volumes = await this.catalogRepository.findVolumesOfSeries(seriesIds);
    for (const volume of volumes) {
      if (!volume.asin || volume.pinned) continue;
      const date = volume.audioReleaseDate ?? volume.releaseDate;
      const near = !date || Math.abs(Date.parse(date) - now.getTime()) <= 30 * DAY;
      if (!near) continue;
      const facts = await this.audnexus.lookup(volume.asin);
      if (!facts) continue;
      await this.catalogRepository.updateVolume(volume.id, {
        ...(facts.releaseDate ? { audioReleaseDate: facts.releaseDate } : {}),
        ...(facts.narrators.length ? { narrators: facts.narrators } : {}),
      });
    }
  }

  private async lookFor(
    watch: WatchRow,
    track: TrackRow,
    settings: Awaited<ReturnType<RequestAutomationSettingsService['get']>>,
    batch: AlertBatch,
    now: Date,
  ): Promise<void> {
    const user = await this.auth.findActingUser(watch.userId);
    const volume = await this.workOf(watch, new Map());
    if (!user || !volume) {
      await this.repository.updateTrack(track.id, { state: 'stopped' });
      return;
    }
    const series = watch.seriesId !== null ? await this.catalogRepository.findSeries(watch.seriesId) : null;
    const authors = watch.authorName ? [watch.authorName] : [];
    const work = {
      title: volume.title,
      authors,
      seriesName: series?.name ?? null,
      seriesIndex: volume.position !== null && Number.isInteger(volume.position) ? volume.position : null,
      isbn13: volume.isbn13,
      language: watch.language,
    };
    await this.repository.updateTrack(track.id, { lastSearchedAt: now, nextSearchAt: nextSearchAt(track.releaseDate, now) });
    await this.repository.recordEvent({
      userId: watch.userId,
      watchId: watch.id,
      trackId: track.id,
      kind: 'source_search',
      dedupeKey: `search:${track.id}:${now.toISOString()}`,
    });

    const result = await this.search.search(
      {
        id: -track.id,
        mediaKind: track.mediaKind,
        title: work.title,
        authors: work.authors,
        seriesName: work.seriesName,
        seriesIndex: work.seriesIndex,
        isbn10: null,
        isbn13: work.isbn13,
        preferredFormats: [],
        language: work.language,
        metadataSources: [],
      },
      { refresh: true },
    );
    const tiers = settings.profiles[track.mediaKind]?.length ?? 0;
    const found = result.releases.map((release) => ({
      key: `${release.indexerId}:${release.guid}`,
      title: release.title,
      tier: release.tier,
      score: release.score,
    }));
    const group = watch.seriesId !== null ? `series:${watch.seriesId}` : `watch:${watch.id}`;
    const actionUrl = watch.seriesId !== null ? `/series/${watch.seriesId}` : '/following';
    if (track.state === 'owned_below') {
      await this.upgrades.offerUpgrade(watch, track, found, settings.profiles[track.mediaKind] ?? [], settings.autoGrabMinScore, batch, actionUrl);
      return;
    }
    const judged = judgeReleases(found, track.cutoffTier, settings.autoGrabMinScore, tiers);
    for (const release of judged.matching) await this.repository.seeRelease(track.id, release.key, release.title, release.tier);
    if (judged.wish && watch.scope === 'download') {
      await this.downloads.start(watch, track, user, work, volume.id);
    } else if (judged.wish) {
      await this.repository.updateTrack(track.id, { state: 'found_wish' });
      batch.add({
        userId: watch.userId,
        group,
        type: NotificationType.WatchAvailable,
        line: `${volume.title} (${track.mediaKind}): ${judged.wish.title}`,
        dedupeKey: `available:${track.id}`,
        watchId: watch.id,
        trackId: track.id,
        actionUrl,
        title: (count) => (count === 1 ? 'Available at your sources' : `${count} books available at your sources`),
        meta: { watchId: watch.id, mediaKind: track.mediaKind },
      });
    } else if (judged.below) {
      await this.repository.updateTrack(track.id, { state: 'found_below_wish' });
      if (watch.alertBelowWish) {
        batch.add({
          userId: watch.userId,
          group,
          type: NotificationType.WatchBelowWish,
          line: `${volume.title} (${track.mediaKind}): ${judged.below.title}`,
          dedupeKey: `below:${track.id}`,
          watchId: watch.id,
          trackId: track.id,
          actionUrl,
          title: (count) => (count === 1 ? 'Found, below your wish' : `${count} books found below your wish`),
          meta: { watchId: watch.id, mediaKind: track.mediaKind },
        });
      }
    }
  }

  private async exclusive(name: string, run: () => Promise<void>): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await run();
    } catch (error) {
      this.logger.warn(
        `[watches.${name}] [fail] error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - follow pass stopped`,
      );
    } finally {
      this.running = false;
    }
  }
}
