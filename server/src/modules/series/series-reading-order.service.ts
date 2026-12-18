import { BadRequestException, Injectable } from '@nestjs/common';
import { canonicalSeriesIndex, createsReadingOrderCycle, SERIES_READ_FIRST, type SeriesReadingOrderState } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { SetSeriesReadingOrderDto } from './dto/set-reading-order.dto';
import { SeriesReadingOrderRepository, type ReadingLineRow } from './series-reading-order.repository';
import { SeriesVisibilityService } from './series-visibility.service';
import type { ReadingMovesBySeries } from './utils/reading-order-sql';
import { readingMarkers, resolveReadingOrder } from './utils/reading-order.utils';

/** Each move is a term in every query that reads the order, so one reader's order stays small. */
export const MAX_READING_ORDER_MOVES = 200;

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

  /** The book to open next in each series, in this reader's order: the one in progress, else the first not finished. */
  async nextBooks(user: RequestUser, seriesIds: number[], libraryIds: number[], moves: ReadingMovesBySeries): Promise<Map<number, ReadingLineRow>> {
    return this.repo.findNextInReadingOrder({ seriesIds, userId: user.id, libraryIds, moves, contentFilters: this.filtersOf(user) });
  }

  /**
   * The reader's order and where they stand in it, read from the given libraries. Only the moves that
   * apply are returned: one caught in a loop keeps its book in series order, so no card claims it moved.
   */
  async state(user: RequestUser, seriesId: number, libraryIds: number[]): Promise<SeriesReadingOrderState> {
    const stored = (await this.repo.findMoves(user.id, [seriesId])).get(seriesId) ?? [];
    const resolved = resolveReadingOrder(stored);
    const moves = new Map([[seriesId, resolved]]);
    const [lines, nexts] = await Promise.all([
      this.repo.findReadingLines({ seriesIds: [seriesId], userId: user.id, libraryIds, moves, contentFilters: this.filtersOf(user) }),
      this.nextBooks(user, [seriesId], libraryIds, moves),
    ]);
    const { here, next } = readingMarkers(lines.get(seriesId) ?? [], nexts.get(seriesId) ?? null);
    const applied = new Set(resolved.map((move) => move.position));
    return { moves: stored.filter((move) => applied.has(canonicalSeriesIndex(move.position) ?? '')), here, next };
  }

  private filtersOf(user: RequestUser) {
    return user.isSuperuser ? undefined : user.contentFilters;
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
    const isNew = !stored.some((move) => canonicalSeriesIndex(move.position) === position);
    if (isNew && stored.length >= MAX_READING_ORDER_MOVES) {
      throw new BadRequestException(`a reading order holds at most ${MAX_READING_ORDER_MOVES} moved books per series`);
    }
    if (createsReadingOrderCycle(stored, position, readAfter)) {
      throw new BadRequestException('a book cannot be read after itself or after a book that is read after it');
    }
    await this.repo.saveMove(user.id, seriesId, position, readAfter);
    return this.state(user, seriesId, libraryIds);
  }
}
