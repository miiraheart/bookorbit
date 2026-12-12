import { HttpException, Injectable, Logger } from '@nestjs/common';
import { NotificationType, type BookRequestMediaKind } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { BookRequestService } from '../book-request/book-request.service';
import { SeriesCatalogRepository } from '../series-catalog/series-catalog.repository';
import { AlertBatch } from './watch-alerts';
import { WatchUpgradeService } from './watch-upgrade.service';
import { WatchesRepository, type TrackRow, type WatchRow } from './watches.repository';

const DAY = 24 * 60 * 60_000;
/** Downloads a follow may start on its own in a day, per reader. */
const AUTO_DOWNLOADS_PER_DAY = 5;

/** Downloads a follow starts, and the requests it is waiting on. */
@Injectable()
export class WatchDownloadService {
  private readonly logger = new Logger(WatchDownloadService.name);
  now = () => new Date();

  constructor(
    private readonly repository: WatchesRepository,
    private readonly catalogRepository: SeriesCatalogRepository,
    private readonly requests: BookRequestService,
    private readonly upgrades: WatchUpgradeService,
  ) {}

  /**
   * The follow asked for the book itself, and a release that meets the wish is at a source: a normal
   * request, which the request automation grabs by the release profile, beside the other format
   * when that one is on the shelf. Never past the "already in your library" check, and no more than
   * a few a day per reader. A refusal leaves the track to be looked at again.
   */
  async start(
    watch: WatchRow,
    track: TrackRow,
    user: RequestUser,
    work: { title: string; authors: string[]; seriesName: string | null; seriesIndex: number | null; isbn13: string | null; language: string | null },
    volumeId: number | null,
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
    const shelf = volumeId !== null ? ((await this.catalogRepository.findVolumeBookIds(volumeId))[0] ?? null) : null;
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
  async followRequests(batch: AlertBatch): Promise<void> {
    const rows = (await this.repository.liveBookWatches()).filter(({ track }) => track.requestId !== null);
    const statuses = await this.repository.requestStatuses(rows.map(({ track }) => track.requestId!));
    for (const { watch, track } of rows) {
      const request = statuses.get(track.requestId!);
      if (!request) continue;
      if (request.status === 'available' && track.upgradeFromBookId !== null && request.matchedBookId !== null) {
        await this.upgrades.landed(watch, track, track.upgradeFromBookId, request.matchedBookId, batch);
        await this.repository.updateTrack(track.id, {
          state: 'owned',
          satisfiedBookId: request.matchedBookId,
          upgradeFromBookId: null,
          requestId: null,
        });
      } else if (request.status === 'available') {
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
        await this.repository.updateTrack(track.id, { state: track.upgradeFromBookId !== null ? 'owned_below' : 'released', requestId: null });
        await this.repository.forgetEvent(`download:${track.id}`);
        if (track.upgradeFromBookId !== null) await this.repository.forgetEvent(`upgrade-request:${track.id}:${track.upgradeFromBookId}`);
      }
    }
  }
}
