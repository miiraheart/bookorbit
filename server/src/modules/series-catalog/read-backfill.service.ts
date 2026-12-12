import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import {
  GOODREADS_OWN_SOURCE_ID,
  NotificationType,
  type ReadBackfillChange,
  type ReadBackfillReport,
  type ReadSyncChange,
  type ReadSyncState,
} from '@bookorbit/types';

import { SystemCron } from '../../common/decorators/system-cron.decorator';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { GoodreadsRepository } from '../goodreads/goodreads.repository';
import { NotificationService } from '../notification/notification.service';
import { UserBookStatusService } from '../user-book-status/user-book-status.service';
import { planReadBackfill, shelfTarget, type ShelfItem } from './read-backfill';
import { ReadBackfillRepository } from './read-backfill.repository';
import { SeriesSettingsRepository } from './series-settings.repository';

/** The key a shelf item is known by from one sync to the next. */
export function shelfKey(item: ShelfItem): string {
  return item.goodreadsId ? `gr:${item.goodreadsId}` : item.isbn13 ? `isbn:${item.isbn13}` : `title:${item.title.toLowerCase()}`;
}

/** One notification for a sync: the book and its old and new status, or a count with one line per book. */
export function readSyncMessage(changes: ReadBackfillChange[]): { title: string; message: string } {
  const line = (change: ReadBackfillChange) => `${change.title}: was ${change.from}, now ${change.to} (from Goodreads)`;
  if (changes.length === 1) return { title: `Marked ${changes[0]!.to} from Goodreads`, message: line(changes[0]!) };
  return { title: `${changes.length} books marked from Goodreads`, message: changes.map(line).join('\n') };
}

/**
 * Carries the reader's own Goodreads "read" and "currently-reading" shelves onto the library books
 * that are those books. First a catch-up she previews and confirms; from then on, until she turns
 * it off, each book newly on those shelves marks its unread copies on its own, with a notification
 * and a line in the list of what the sync changed. Copies she set by hand are never touched.
 */
@Injectable()
export class ReadBackfillService {
  private readonly logger = new Logger(ReadBackfillService.name);
  now = () => new Date();

  constructor(
    private readonly goodreads: GoodreadsRepository,
    private readonly repository: ReadBackfillRepository,
    private readonly statuses: UserBookStatusService,
    private readonly settings: SeriesSettingsRepository,
    private readonly notifications: NotificationService,
  ) {}

  /** The catch-up: a preview, or, only with her confirm, the same changes written. */
  async run(userId: number, dryRun: boolean, confirmed = false): Promise<ReadBackfillReport> {
    if (!dryRun && !confirmed) throw new BadRequestException('Confirm the preview before marking books');
    const items = await this.shelfItems(userId);
    const plan = await this.plan(userId, items);
    if (!dryRun) {
      await this.apply(userId, plan.changes);
      const ledger = await this.settings.readSyncLedger(userId);
      await this.settings.saveReadSyncLedger(userId, {
        seen: [...new Set([...ledger.seen, ...items.map(shelfKey)])],
        changes: [...this.entries(plan.changes, 'catch-up'), ...ledger.changes],
      });
      const current = await this.settings.get(userId);
      if (current.readSync === null) await this.settings.save(userId, { ...current, readSync: true });
    }
    this.logger.log(
      `[series_catalog.read_backfill] [end] userId=${userId} dryRun=${dryRun} shelfItems=${items.length} matched=${plan.matched} changes=${plan.changes.length} unchanged=${plan.unchanged} unmatched=${plan.unmatched} - read state backfill ${dryRun ? 'planned' : 'applied'}`,
    );
    return { dryRun, shelfItems: items.length, ...plan };
  }

  async state(userId: number): Promise<ReadSyncState> {
    const [settings, ledger] = await Promise.all([this.settings.get(userId), this.settings.readSyncLedger(userId)]);
    return { enabled: settings.readSync, changes: ledger.changes };
  }

  /** Each hour: books newly on the shelves of every reader whose sync is on. */
  @SystemCron(CronExpression.EVERY_HOUR)
  async syncAll(): Promise<void> {
    for (const userId of await this.settings.readSyncUserIds()) {
      try {
        await this.syncNew(userId);
      } catch (error) {
        this.logger.warn(
          `[series_catalog.read_sync] [fail] userId=${userId} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - read sync skipped`,
        );
      }
    }
  }

  /** Books on her shelves the sync has not looked at yet; the ones it already saw are left to her. */
  async syncNew(userId: number): Promise<ReadBackfillChange[]> {
    if ((await this.settings.get(userId)).readSync !== true) return [];
    const items = await this.shelfItems(userId);
    const ledger = await this.settings.readSyncLedger(userId);
    const seen = new Set(ledger.seen);
    const fresh = items.filter((item) => !seen.has(shelfKey(item)));
    if (fresh.length === 0) return [];
    const { changes } = await this.plan(userId, fresh);
    await this.apply(userId, changes);
    await this.settings.saveReadSyncLedger(userId, {
      seen: [...seen, ...fresh.map(shelfKey)],
      changes: [...this.entries(changes, 'sync'), ...ledger.changes],
    });
    if (changes.length > 0) {
      const { title, message } = readSyncMessage(changes);
      await this.notifications.notify({
        type: NotificationType.GoodreadsReadSync,
        title,
        message,
        actionUrl: '/my-series',
        scope: { kind: 'user', userId },
        meta: { bookIds: changes.map((change) => change.bookId) },
      });
    }
    this.logger.log(`[series_catalog.read_sync] [end] userId=${userId} newItems=${fresh.length} changes=${changes.length} - read sync applied`);
    return changes;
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

  private async plan(userId: number, items: ShelfItem[]) {
    const books = await this.repository.findBooks(
      [...new Set(items.map((item) => item.goodreadsId).filter((value): value is string => !!value))],
      [...new Set(items.map((item) => item.isbn13).filter((value): value is string => !!value))],
      [...new Set(items.flatMap((item) => item.bookIds))],
    );
    const statuses = await this.repository.statuses(
      userId,
      books.map((book) => book.bookId),
    );
    return planReadBackfill(items, books, statuses);
  }

  private async apply(userId: number, changes: ReadBackfillChange[]): Promise<void> {
    for (const change of changes) {
      const endedOn =
        change.to === 'read' && change.finishedAt && /^\d{4}-\d{2}-\d{2}/.test(change.finishedAt) ? change.finishedAt.slice(0, 10) : undefined;
      await this.statuses.updateManual(userId, change.bookId, { status: change.to }, endedOn ? { endedOn } : undefined);
    }
  }

  private entries(changes: ReadBackfillChange[], origin: ReadSyncChange['origin']): ReadSyncChange[] {
    const at = this.now().toISOString();
    return changes.map((change) => ({ bookId: change.bookId, title: change.title, from: change.from, to: change.to, at, origin }));
  }
}
