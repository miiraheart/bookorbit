import { BadRequestException, Injectable } from '@nestjs/common';
import { canonicalSeriesIndex, SERIES_READ_FIRST, type SeriesReadingOrderState } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { SetSeriesReadingOrderDto } from './dto/set-reading-order.dto';
import { SeriesReadingOrderRepository, type ReadingLineRow } from './series-reading-order.repository';
import { SeriesVisibilityService } from './series-visibility.service';
import type { ReadingMovesBySeries } from './utils/reading-order-sql';
import { createsReadingOrderCycle, readingMarkers, resolveReadingOrder } from './utils/reading-order.utils';

/**
 * A reader's own order for a series (New Spring after book 10, say), and the one place every "next"
 * reads it from: the series page, its markers, the reader's next book and the series list.
 */
@Injectable()
export class SeriesReadingOrderService {
  constructor(
    private readonly repo: SeriesReadingOrderRepository,
    private readonly visibility: SeriesVisibilityService,
  ) {}

  /** This reader's moves for each series, ready for series order to apply. */
  async movesFor(userId: number, seriesIds: number[]): Promise<ReadingMovesBySeries> {
    const stored = await this.repo.findMoves(userId, seriesIds);
    return new Map([...stored].map(([seriesId, moves]) => [seriesId, resolveReadingOrder(moves)]));
  }

  /** Each series' volumes in this reader's order, from the given libraries. */
  async lines(user: RequestUser, seriesIds: number[], libraryIds: number[], moves: ReadingMovesBySeries): Promise<Map<number, ReadingLineRow[]>> {
    return this.repo.findReadingLines({
      seriesIds,
      userId: user.id,
      libraryIds,
      moves,
      contentFilters: user.isSuperuser ? undefined : user.contentFilters,
    });
  }

  /** The reader's order and where they stand in it, read from the given libraries. */
  async state(user: RequestUser, seriesId: number, libraryIds: number[]): Promise<SeriesReadingOrderState> {
    const stored = (await this.repo.findMoves(user.id, [seriesId])).get(seriesId) ?? [];
    const moves = new Map([[seriesId, resolveReadingOrder(stored)]]);
    const line = (await this.lines(user, [seriesId], libraryIds, moves)).get(seriesId) ?? [];
    const { here, next } = readingMarkers(line);
    return { moves: stored, hereBookId: here?.bookId ?? null, nextBookId: next?.bookId ?? null };
  }

  /** Moves one position for this reader only, or puts it back in series order. */
  async set(user: RequestUser, seriesId: number, dto: SetSeriesReadingOrderDto): Promise<SeriesReadingOrderState> {
    const libraryIds = await this.visibility.visibleLibraryIds(user, seriesId);
    const position = canonicalSeriesIndex(dto.position);
    if (position === null) throw new BadRequestException('position must be a series position such as 3 or 3.5');

    if (dto.readAfter === null) {
      await this.repo.clearMove(user.id, seriesId, position);
      return this.state(user, seriesId, libraryIds);
    }

    const readAfter = dto.readAfter === SERIES_READ_FIRST ? null : canonicalSeriesIndex(dto.readAfter);
    if (dto.readAfter !== SERIES_READ_FIRST && readAfter === null) throw new BadRequestException('readAfter must be a series position or "first"');
    const stored = (await this.repo.findMoves(user.id, [seriesId])).get(seriesId) ?? [];
    if (createsReadingOrderCycle(stored, position, readAfter)) {
      throw new BadRequestException('a book cannot be read after itself or after a book that is read after it');
    }
    await this.repo.saveMove(user.id, seriesId, position, readAfter);
    return this.state(user, seriesId, libraryIds);
  }
}
