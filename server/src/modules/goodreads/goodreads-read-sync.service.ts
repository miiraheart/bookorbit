import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { NotificationType, type GoodreadsReadSyncConfirmResult, type GoodreadsReadSyncCopy, type GoodreadsReadSyncState } from '@bookorbit/types';

import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { GoodreadsReadSyncTrigger } from '../../db/schema';
import { NotificationService } from '../notification/notification.service';
import { UserBookStatusService } from '../user-book-status/user-book-status.service';
import { GoodreadsReadSyncRepository, type ReadSyncCandidate } from './goodreads-read-sync.repository';

const NOTIFY_TITLES = 8;

/** A copy the sync may mark on its own: no status yet, or an "unread" nobody set by hand. */
function markable(candidate: Pick<ReadSyncCandidate, 'status' | 'source'>): boolean {
  return candidate.status === null || (candidate.status === 'unread' && candidate.source !== 'manual');
}

function copy(candidate: ReadSyncCandidate): GoodreadsReadSyncCopy {
  return {
    bookId: candidate.bookId,
    title: candidate.title,
    goodreadsTitle: candidate.goodreadsTitle,
    setOn: candidate.status === null ? null : (candidate.statusUpdatedAt?.toISOString() ?? null),
  };
}

function errorText(err: unknown): string {
  return sanitizeLogValue(err instanceof Error ? err.message : String(err));
}

/**
 * Carries her own Goodreads read shelf onto her library copies (Mira, 2026-12-11, bead 2zd). A preview first, and
 * nothing written before her Confirm; from then on, until she turns it off, each push of her shelves marks the copies
 * of newly read books, with a notification. Only a copy with no status or an "unread" nobody set by hand is marked;
 * an "unread" set by hand is marked only when she ticks it in the preview. No finish date is written, Goodreads is
 * never touched, and a copy is marked at most once: one she sets back stays as she left it.
 */
@Injectable()
export class GoodreadsReadSyncService {
  private readonly logger = new Logger(GoodreadsReadSyncService.name);

  constructor(
    private readonly repo: GoodreadsReadSyncRepository,
    private readonly statuses: UserBookStatusService,
    private readonly scope: LibraryScopeService,
    private readonly notifications: NotificationService,
  ) {}

  async state(userId: number): Promise<GoodreadsReadSyncState> {
    const [source, candidates, log] = await Promise.all([this.repo.ownSource(userId), this.candidatesFor(userId), this.repo.log(userId)]);
    const on = source?.readSyncConfirmedAt != null && source.readingStateMode === 'on';
    return {
      state: on ? 'on' : source?.readSyncConfirmedAt ? 'off' : 'pending',
      confirmedAt: source?.readSyncConfirmedAt?.toISOString() ?? null,
      toMark: candidates.filter(markable).map(copy),
      setByHand: candidates.filter((candidate) => !markable(candidate)).map(copy),
      log: log.map((row) => ({
        bookId: row.bookId,
        title: row.title,
        from: row.fromStatus,
        to: row.toStatus,
        trigger: row.trigger,
        at: row.at.toISOString(),
      })),
    };
  }

  /**
   * Her Confirm of the preview: the copies to mark, and of those set to "unread" by hand only the ones she ticked.
   * The list is planned again here, so a copy she changed meanwhile is left alone. Turns the sync on.
   */
  async confirm(userId: number, includeBookIds: readonly number[]): Promise<GoodreadsReadSyncConfirmResult> {
    const source = await this.repo.ownSource(userId);
    if (!source) throw new BadRequestException('Your Goodreads shelves have not been synced yet');
    const ticked = new Set(includeBookIds);
    const chosen = (await this.candidatesFor(userId)).filter((candidate) => markable(candidate) || ticked.has(candidate.bookId));
    const marked = await this.apply(userId, chosen, 'catch-up', ticked);
    await this.repo.setState(source.id, 'on', new Date());
    this.logger.log(
      `[goodreads.read_sync] [end] userId=${userId} trigger=catch-up planned=${chosen.length} marked=${marked.length} - read catch-up applied`,
    );
    return { marked: marked.length, state: await this.state(userId) };
  }

  /** Off until the next Confirm; the copies already marked stay marked. */
  async turnOff(userId: number): Promise<GoodreadsReadSyncState> {
    const source = await this.repo.ownSource(userId);
    if (source) await this.repo.setState(source.id, 'off');
    return await this.state(userId);
  }

  /**
   * After a push of her own shelves: when the sync is on, the copies of books newly on her read shelf are marked, and
   * she hears of it. Never throws: the push itself already succeeded.
   */
  async afterOwnPush(userId: number): Promise<void> {
    const startedAt = Date.now();
    try {
      const source = await this.repo.ownSource(userId);
      if (!source?.readSyncConfirmedAt || source.readingStateMode !== 'on') return;
      const marked = await this.apply(userId, (await this.candidatesFor(userId)).filter(markable), 'sync', new Set());
      if (marked.length > 0) await this.notify(userId, marked);
      this.logger.log(
        `[goodreads.read_sync] [end] userId=${userId} trigger=sync durationMs=${Date.now() - startedAt} marked=${marked.length} - read sync applied`,
      );
    } catch (err) {
      this.logger.error(
        `[goodreads.read_sync] [fail] userId=${userId} trigger=sync durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.constructor.name : 'Error'} error="${errorText(err)}" - read sync failed`,
      );
    }
  }

  private async candidatesFor(userId: number): Promise<ReadSyncCandidate[]> {
    return await this.repo.candidates(userId, await this.scope.visibleIdsOrAllForUserId(userId));
  }

  /** Each copy claimed in the ledger first, so two passes never mark it twice, then marked read with no date. */
  private async apply(
    userId: number,
    chosen: readonly ReadSyncCandidate[],
    trigger: GoodreadsReadSyncTrigger,
    ticked: ReadonlySet<number>,
  ): Promise<ReadSyncCandidate[]> {
    const marked: ReadSyncCandidate[] = [];
    for (const candidate of chosen) {
      const now = await this.repo.statusNow(userId, candidate.bookId);
      const current = { status: now?.status ?? null, source: now?.source ?? null };
      const stillUnread = current.status === null || current.status === 'unread';
      if (!stillUnread || (!markable(current) && !ticked.has(candidate.bookId))) continue;
      const claim = await this.repo.claim(userId, candidate, trigger, current.status);
      if (!claim) continue;
      try {
        // No finish date: an explicit null records a read with no date, where leaving it out would date it today. When
        // the newest attempt is already a finished read, only the status moves, so its own date is kept.
        const finished = await this.repo.latestReadFinished(userId, candidate.bookId);
        await this.statuses.updateManual(userId, candidate.bookId, finished ? { status: 'read' } : { status: 'read', finishedAt: null });
        marked.push(candidate);
      } catch (err) {
        await this.repo.release(claim.id);
        this.logger.warn(
          `[goodreads.read_sync] [fail] userId=${userId} bookId=${candidate.bookId} trigger=${trigger} errorClass=${err instanceof Error ? err.constructor.name : 'Error'} error="${errorText(err)}" - copy not marked`,
        );
      }
    }
    return marked;
  }

  private async notify(userId: number, marked: readonly ReadSyncCandidate[]): Promise<void> {
    const titles = marked.slice(0, NOTIFY_TITLES).map((candidate) => candidate.title);
    const more = marked.length - titles.length;
    await this.notifications.notify({
      type: NotificationType.GoodreadsReadSync,
      title: marked.length === 1 ? `Marked read from Goodreads: ${titles[0]}` : `${marked.length} books marked read from Goodreads`,
      message: more > 0 ? `${titles.join(', ')} and ${more} more` : titles.join(', '),
      actionUrl: '/goodreads',
      meta: { bookIds: marked.map((candidate) => candidate.bookId) },
      scope: { kind: 'user', userId },
    });
  }
}
