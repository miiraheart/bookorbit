import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { WatchUpgradeOffer } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { BookRequestService } from '../book-request/book-request.service';
import { SeriesCatalogRepository } from '../series-catalog/series-catalog.repository';
import { WatchUpgradesRepository } from './watch-upgrades.repository';
import { WatchesRepository } from './watches.repository';

/**
 * "Get the better edition": the one place a follow files a request past the "already in your
 * library" check, and only because she tapped it for this one book. The passes only alert.
 */
@Injectable()
export class WatchUpgradeRequestService {
  private readonly logger = new Logger(WatchUpgradeRequestService.name);

  constructor(
    private readonly repository: WatchesRepository,
    private readonly upgrades: WatchUpgradesRepository,
    private readonly catalog: SeriesCatalogRepository,
    private readonly requests: BookRequestService,
  ) {}

  offers(user: RequestUser): Promise<WatchUpgradeOffer[]> {
    return this.upgrades.offers(user.id);
  }

  async requestBetterEdition(trackId: number, user: RequestUser): Promise<{ requestId: number }> {
    const offer = (await this.upgrades.offers(user.id)).find((entry) => entry.trackId === trackId);
    if (!offer) throw new NotFoundException('No better edition is waiting for this book');
    const watch = await this.repository.find(offer.watchId);
    if (!watch || watch.userId !== user.id) throw new NotFoundException('No better edition is waiting for this book');
    const volume = watch.volumeId !== null ? await this.catalog.findVolume(watch.volumeId) : null;
    const series = watch.seriesId !== null ? await this.catalog.findSeries(watch.seriesId) : null;
    const isbn13 = volume?.isbn13 ?? watch.isbn13;
    const position = volume?.position ?? null;
    const recorded = await this.repository.recordEvent({
      userId: user.id,
      watchId: watch.id,
      trackId,
      kind: 'upgrade_requested',
      dedupeKey: `upgrade-request:${trackId}:${offer.bookId ?? 0}`,
      payload: { fromBookId: offer.bookId, releaseTitle: offer.releaseTitle },
    });
    if (!recorded) throw new ConflictException('The better edition was already asked for');
    try {
      const result = await this.requests.submit(
        {
          mediaKind: offer.mediaKind,
          title: volume?.title ?? watch.title,
          ...(watch.authorName ? { authors: [watch.authorName] } : {}),
          ...(series?.name ? { seriesName: series.name } : {}),
          ...(position !== null && Number.isInteger(position) ? { seriesIndex: position } : {}),
          ...(isbn13 ? { isbn13 } : {}),
          ...(watch.language ? { language: watch.language } : {}),
          requestAnyway: true,
        },
        user,
      );
      await this.repository.updateTrack(trackId, { state: 'requested', requestId: result.request.id });
      this.logger.log(
        `[watches.upgrade_request] [end] userId=${user.id} trackId=${trackId} fromBookId=${offer.bookId ?? 'none'} requestId=${result.request.id} - better edition requested by the reader`,
      );
      return { requestId: result.request.id };
    } catch (error) {
      await this.repository.forgetEvent(`upgrade-request:${trackId}:${offer.bookId ?? 0}`);
      throw error;
    }
  }
}
