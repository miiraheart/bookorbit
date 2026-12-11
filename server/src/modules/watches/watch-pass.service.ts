import { HttpException, Injectable, Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { NotificationType, type BookRequestMediaKind, type SeriesVolumeRow } from '@bookorbit/types';

import { SystemCron } from '../../common/decorators/system-cron.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { AuthService } from '../auth/auth.service';
import { BookRequestService } from '../book-request/book-request.service';
import { RequestAutomationSettingsService } from '../book-request/fulfillment/request-automation-settings.service';
import { IndexerSearchService } from '../book-request/indexers/indexer-search.service';
import { SeriesCatalogRepository } from '../series-catalog/series-catalog.repository';
import { SeriesCatalogService } from '../series-catalog/series-catalog.service';
import { SeriesViewService } from '../series-catalog/series-view.service';
import { AudnexusDatesClient } from './audnexus-dates.client';
import { AlertBatch, WatchAlertsService } from './watch-alerts';
import { WatchFollowService } from './watch-follow.service';
import { dateChanged, judgeReleases, nextSearchAt, stateFromDate } from './watch-steps';
import { WatchesRepository, type TrackRow, type WatchRow } from './watches.repository';

const DAY = 24 * 60 * 60_000;
/** Series looked at in one daily pass, at most. */
const SERIES_PER_PASS = 200;
/** Source searches in one hourly tick, and in a day: every search hits every source. */
const SEARCHES_PER_TICK = 8;
const SEARCHES_PER_DAY = 120;
/** Downloads a follow may start on its own in a day, per reader. */
const AUTO_DOWNLOADS_PER_DAY = 5;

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
    private readonly requests: BookRequestService,
    private readonly search: IndexerSearchService,
    private readonly automation: RequestAutomationSettingsService,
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
    await this.datesAndReleases(batch, now);
    const sent = await this.alerts.flush(batch);
    this.logger.log(`[watches.daily] [end] refreshed=${toRefresh.length} follows=${follows.length} alerts=${sent} - daily follow pass done`);
  }

  /** Sources for followed books that are out, downloads a follow asked for, and books that landed. */
  async sourcePass(): Promise<void> {
    const now = this.now();
    const batch = new AlertBatch();
    await this.followRequests(batch);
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
  private async datesAndReleases(batch: AlertBatch, now: Date): Promise<void> {
    const today = now.toISOString().slice(0, 10);
    const rows = await this.repository.liveBookWatches();
    const owned = await this.ownedFormats(rows.map(({ watch }) => watch));
    const volumes = new Map<number, Awaited<ReturnType<SeriesCatalogRepository['findVolume']>>>();
    for (const { watch, track } of rows) {
      if (watch.volumeId === null) continue;
      if (!volumes.has(watch.volumeId)) volumes.set(watch.volumeId, await this.catalogRepository.findVolume(watch.volumeId));
      const volume = volumes.get(watch.volumeId);
      if (!volume) continue;
      const ownedBy = owned.get(`${watch.userId}:${watch.volumeId}:${track.mediaKind}`);
      if (ownedBy !== undefined) {
        await this.repository.updateTrack(track.id, { state: 'owned', satisfiedBookId: ownedBy });
        continue;
      }
      const date = track.mediaKind === 'audiobook' ? (volume.audioReleaseDate ?? volume.releaseDate) : volume.releaseDate;
      const group = watch.seriesId !== null ? `series:${watch.seriesId}` : `watch:${watch.id}`;
      const actionUrl = watch.seriesId !== null ? `/series/${watch.seriesId}` : '/watching';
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
    }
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
    const volume = watch.volumeId !== null ? await this.catalogRepository.findVolume(watch.volumeId) : null;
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
    const judged = judgeReleases(found, track.cutoffTier, settings.autoGrabMinScore, tiers);
    for (const release of judged.matching) await this.repository.seeRelease(track.id, release.key, release.title, release.tier);
    const group = watch.seriesId !== null ? `series:${watch.seriesId}` : `watch:${watch.id}`;
    const actionUrl = watch.seriesId !== null ? `/series/${watch.seriesId}` : '/watching';
    if (judged.wish && watch.scope === 'download') {
      await this.startDownload(watch, track, user, work, volume.id);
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

  /**
   * The follow asked for the book itself, and a release that meets the wish is at a source: a normal
   * request, which the request automation grabs by the release profile, beside the other format
   * when that one is on the shelf. Never past the "already in your library" check, and no more than
   * a few a day per reader. A refusal leaves the track to be looked at again.
   */
  private async startDownload(
    watch: WatchRow,
    track: TrackRow,
    user: RequestUser,
    work: { title: string; authors: string[]; seriesName: string | null; seriesIndex: number | null; isbn13: string | null; language: string | null },
    volumeId: number,
  ): Promise<void> {
    if (track.requestId !== null) return;
    const started = await this.repository.recordEvent({
      userId: watch.userId,
      watchId: watch.id,
      trackId: track.id,
      kind: 'download_started',
      dedupeKey: `download:${track.id}`,
      payload: {},
    });
    if (!started) return;
    if ((await this.downloadsToday(watch.userId)) > AUTO_DOWNLOADS_PER_DAY) {
      await this.repository.updateTrack(track.id, { nextSearchAt: new Date(this.now().getTime() + DAY) });
      await this.repository.forgetEvent(`download:${track.id}`);
      return;
    }
    const shelf = (await this.catalogRepository.findVolumeBookIds(volumeId))[0] ?? null;
    try {
      const result = await this.requests.submit(
        {
          ...(shelf !== null ? { targetBookId: shelf, fromBookPage: true } : {}),
          mediaKind: track.mediaKind,
          title: work.title,
          ...(work.authors.length ? { authors: work.authors } : {}),
          ...(work.seriesName ? { seriesName: work.seriesName } : {}),
          ...(work.seriesIndex !== null ? { seriesIndex: work.seriesIndex } : {}),
          ...(work.isbn13 ? { isbn13: work.isbn13 } : {}),
          ...(work.language ? { language: work.language } : {}),
        },
        user,
      );
      await this.repository.updateTrack(track.id, { state: 'requested', requestId: result.request.id });
    } catch (error) {
      const code = error instanceof HttpException ? ((error.getResponse() as { errorCode?: string }).errorCode ?? null) : null;
      await this.repository.forgetEvent(`download:${track.id}`);
      if (code === 'SUBMIT_POSSIBLY_OWNED' || code === 'SUBMIT_TARGET_BOOK_HAS_MEDIUM')
        await this.repository.updateTrack(track.id, { state: 'found_below_wish' });
      this.logger.log(`[watches.download] [end] trackId=${track.id} code=${code ?? 'error'} - follow download not started`);
    }
  }

  private async downloadsToday(userId: number): Promise<number> {
    return this.repository.countEvents(userId, 'download_started', new Date(this.now().getTime() - DAY));
  }

  /** Requests a follow started: landed in the library, or failed and back to waiting. */
  private async followRequests(batch: AlertBatch): Promise<void> {
    const rows = (await this.repository.liveBookWatches()).filter(({ track }) => track.requestId !== null);
    const statuses = await this.repository.requestStatuses(rows.map(({ track }) => track.requestId!));
    for (const { watch, track } of rows) {
      const request = statuses.get(track.requestId!);
      if (!request) continue;
      if (request.status === 'available') {
        await this.repository.updateTrack(track.id, { state: 'owned', satisfiedBookId: request.matchedBookId });
        batch.add({
          userId: watch.userId,
          group: watch.seriesId !== null ? `series:${watch.seriesId}` : `watch:${watch.id}`,
          type: NotificationType.WatchLanded,
          line: `${watch.title} (${track.mediaKind})`,
          dedupeKey: `landed:${track.id}`,
          watchId: watch.id,
          trackId: track.id,
          actionUrl: request.matchedBookId ? `/books/${request.matchedBookId}` : '/watching',
          title: (count) => (count === 1 ? 'Now in your library' : `${count} books now in your library`),
          meta: { watchId: watch.id, mediaKind: track.mediaKind as BookRequestMediaKind },
        });
      } else if (['failed', 'cancelled', 'rejected'].includes(request.status)) {
        await this.repository.updateTrack(track.id, { state: 'released', requestId: null });
        await this.repository.forgetEvent(`download:${track.id}`);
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
