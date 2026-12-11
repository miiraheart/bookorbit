import { Injectable, Logger } from '@nestjs/common';
import { GOODREADS_OWN_SOURCE_ID, type ReadBackfillReport } from '@bookorbit/types';

import { GoodreadsRepository } from '../goodreads/goodreads.repository';
import { UserBookStatusService } from '../user-book-status/user-book-status.service';
import { planReadBackfill, shelfTarget, type ShelfItem } from './read-backfill';
import { ReadBackfillRepository } from './read-backfill.repository';

/**
 * Carries the reader's own Goodreads "read" and "currently-reading" shelves onto the library books
 * that are those books, so series progress starts from what she has really read. A dry run only
 * reports; applying writes the same changes, each marked as set by hand.
 */
@Injectable()
export class ReadBackfillService {
  private readonly logger = new Logger(ReadBackfillService.name);

  constructor(
    private readonly goodreads: GoodreadsRepository,
    private readonly repository: ReadBackfillRepository,
    private readonly statuses: UserBookStatusService,
  ) {}

  async run(userId: number, dryRun: boolean): Promise<ReadBackfillReport> {
    const items = await this.shelfItems(userId);
    const books = await this.repository.findBooks(
      [...new Set(items.map((item) => item.goodreadsId).filter((value): value is string => !!value))],
      [...new Set(items.map((item) => item.isbn13).filter((value): value is string => !!value))],
      [...new Set(items.flatMap((item) => item.bookIds))],
    );
    const statuses = await this.repository.statuses(
      userId,
      books.map((book) => book.bookId),
    );
    const plan = planReadBackfill(items, books, statuses);
    if (!dryRun) {
      for (const change of plan.changes) {
        const endedOn =
          change.to === 'read' && change.finishedAt && /^\d{4}-\d{2}-\d{2}/.test(change.finishedAt) ? change.finishedAt.slice(0, 10) : undefined;
        await this.statuses.updateManual(userId, change.bookId, { status: change.to }, endedOn ? { endedOn } : undefined);
      }
    }
    this.logger.log(
      `[series_catalog.read_backfill] [end] userId=${userId} dryRun=${dryRun} shelfItems=${items.length} matched=${plan.matched} changes=${plan.changes.length} unchanged=${plan.unchanged} unmatched=${plan.unmatched} - read state backfill ${dryRun ? 'planned' : 'applied'}`,
    );
    return { dryRun, shelfItems: items.length, ...plan };
  }

  /** Her own shelves only: a friend's list says nothing about what she read. */
  async shelfItems(userId: number): Promise<ShelfItem[]> {
    const data = await this.goodreads.findSnapshot(userId);
    const raw = Array.isArray(data?.items) ? (data.items as Record<string, unknown>[]) : [];
    return raw
      .filter((item) => (item.source ?? GOODREADS_OWN_SOURCE_ID) === GOODREADS_OWN_SOURCE_ID)
      .map((item) => ({
        goodreadsId: typeof item.goodreadsId === 'string' ? item.goodreadsId : null,
        isbn13: typeof item.isbn13 === 'string' ? item.isbn13 : null,
        title: typeof item.title === 'string' ? item.title : '',
        shelves: Array.isArray(item.shelves) ? item.shelves.filter((shelf): shelf is string => typeof shelf === 'string') : [],
        readAt: typeof item.readAt === 'string' ? item.readAt : null,
        bookIds: Array.isArray(item.bookIds) ? item.bookIds.filter((id): id is number => Number.isInteger(id)) : [],
      }))
      .filter((item) => shelfTarget(item.shelves) !== null);
  }
}
