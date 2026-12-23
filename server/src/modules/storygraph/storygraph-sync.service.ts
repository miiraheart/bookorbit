import type { ReadStatus } from '@bookorbit/types';
import type {
  StorygraphActiveSyncStatus,
  StorygraphSyncFailure,
  StorygraphBookSyncEffectiveReason,
  StorygraphBookSyncState,
  StorygraphEdition,
  StorygraphLinkedBook,
  StorygraphLinkResult,
  StorygraphSettings,
  StorygraphSyncPendingSummary,
  UpdateStorygraphBookSyncPayload,
} from '@bookorbit/types';

import { Injectable, Logger } from '@nestjs/common';
import * as cheerio from 'cheerio';
import { distinctUntilChanged, filter, map, merge, Observable, of, Subject } from 'rxjs';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { RequestUser } from '../../common/types/request-user';
import { AuthService } from '../auth/auth.service';
import { LibraryService } from '../library/library.service';
import { StorygraphBlockedError } from './storygraph-blocked.error';
import { StorygraphBookMatchService } from './storygraph-book-match.service';
import { StorygraphClientService, type StorygraphCookies } from './storygraph-client.service';
import { type BookSyncData, type StorygraphBookAccessScope, StorygraphRepository } from './storygraph.repository';
import type { StorygraphSyncRun, StorygraphSyncRunTrigger } from '../../db/schema';
import { StorygraphServerBlockService } from './storygraph-server-block.service';
import type { StorygraphSyncCounts } from './storygraph-sync-runs.repository';
import { StorygraphSyncRunsService } from './storygraph-sync-runs.service';
import { StorygraphSettingsService } from './storygraph-settings.service';
import { STORYGRAPH_BLOCK_BASE_PAUSE_MS, STORYGRAPH_STATUS } from './storygraph.constants';
import {
  normalizeStorygraphBookSyncOverride,
  resolveStorygraphBookSyncDecision,
  resolveStorygraphBookSyncOverrideForToggle,
} from './storygraph-sync-policy';

const SYNC_ALL_BATCH_SIZE = 100;
const SYNC_FAILURE_LIST_LIMIT = 100;

type RunRef = Pick<StorygraphSyncRun, 'id' | 'userId'>;

/** Progress is written at most this often; the heartbeat it carries stays far inside the stale cutoff. */
const PROGRESS_WRITE_MS = 2_000;

interface Pass {
  run: RunRef;
  startedAt: number;
  cancelled: boolean;
  counts: StorygraphSyncCounts;
  lastWriteAt: number;
  /** A single book met the bot check while this pass ran: a paused run stands for it once the pass ends. */
  heldBack: Date | null;
}

const STATUS_MAP: Partial<Record<ReadStatus, string>> = {
  want_to_read: STORYGRAPH_STATUS.WANT_TO_READ,
  reading: STORYGRAPH_STATUS.CURRENTLY_READING,
  rereading: STORYGRAPH_STATUS.REREADING,
  on_hold: STORYGRAPH_STATUS.PAUSED,
  read: STORYGRAPH_STATUS.READ,
  skimmed: STORYGRAPH_STATUS.READ,
  abandoned: STORYGRAPH_STATUS.DID_NOT_FINISH,
};

export type StorygraphSyncBookResult = 'synced' | 'skipped' | 'failed' | 'paused';
type StorygraphBookStateSnapshot = Awaited<ReturnType<StorygraphRepository['findBookState']>>;

function isSuccessStatus(status: number): boolean {
  return (status >= 200 && status < 300) || status === 302 || status === 303;
}

@Injectable()
export class StorygraphSyncService {
  private readonly logger = new Logger(StorygraphSyncService.name);
  private readonly syncStatusEvents = new Subject<{ userId: number; status: StorygraphActiveSyncStatus | null }>();
  private readonly activeSyncs = new Map<number, StorygraphActiveSyncStatus>();
  /** The pass each account's worker is driving, by account. Every cleanup checks it still owns the slot. */
  private readonly passes = new Map<number, Pass>();
  /** A start in progress, so a second request made meanwhile joins it instead of starting a second pass. */
  private readonly starting = new Map<number, { trigger: StorygraphSyncRunTrigger; run: Promise<number> }>();

  constructor(
    private readonly repo: StorygraphRepository,
    private readonly client: StorygraphClientService,
    private readonly matchService: StorygraphBookMatchService,
    private readonly settingsService: StorygraphSettingsService,
    private readonly libraryService: LibraryService,
    private readonly block: StorygraphServerBlockService,
    private readonly runs: StorygraphSyncRunsService,
    private readonly auth: AuthService,
  ) {
    this.block.onRetry(() => this.resumePausedRuns());
    this.runs.trackLiveRuns(() => [...this.passes.values()].map((pass) => pass.run.id));
  }

  /**
   * When the bot check pause ends, each account's paused run picks up its pending books, as that account
   * now stands: its library access and content filters, or no sync at all when it may no longer act.
   */
  async resumePausedRuns(): Promise<void> {
    if (this.block.isBlocked()) return;
    for (const run of await this.runs.pausedRuns()) {
      const userId = run.userId;
      const startedAt = Date.now();
      try {
        const user = await this.auth.findActingUser(userId);
        if (!user || (await this.syncAll(user, 'retry')) === 0) await this.runs.cancelPaused(run, 'not-connected');
      } catch (err) {
        const errorClass = err instanceof Error ? err.constructor.name : 'Error';
        const error = sanitizeLogValue(err instanceof Error ? err.message : String(err));
        this.logger.error(
          `[storygraph.sync_resume] [fail] userId=${userId} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${error}" - resume after the pause failed`,
        );
      }
    }
  }

  async syncBook(userId: number, bookId: number): Promise<StorygraphSyncBookResult> {
    const cookies = await this.settingsService.getCookiesForUser(userId);
    if (!cookies) return 'skipped';

    const book = await this.repo.findBookSyncData(userId, bookId);
    if (!book) return 'skipped';

    const [settings, state] = await Promise.all([this.settingsService.getSettings(userId), this.repo.findBookState(userId, book.bookId)]);
    const decision = this.resolveBookSyncDecision(settings, book, state, true);
    if (!decision.syncEnabled) {
      // A book taken back to "unread" no longer maps to a StoryGraph shelf entry, so drop the
      // synced markers (keeping the match) - otherwise re-adding it later reads as "already
      // synced" against a stale status and is silently skipped.
      if (decision.effectiveReason === 'unread' && state?.lastSyncedAt) {
        await this.repo.resetSyncProgress(userId, book.bookId);
      }
      return 'skipped';
    }
    if (!this.hasChanges(book, state)) return 'skipped';

    try {
      return await this.syncSingleBook(userId, cookies, book, state);
    } catch (err) {
      if (!(err instanceof StorygraphBlockedError)) throw err;
      // A paused run stands for this change, so the whole sync picks it up once the pause ends. A pass
      // already running keeps its own row; it leaves the paused run behind when it ends.
      const pass = this.passes.get(userId);
      if (pass) pass.heldBack = this.retryDate(err);
      else await this.runs.pause(userId, this.retryDate(err));
      return 'paused';
    }
  }

  async getBookSyncState(userId: number, bookId: number): Promise<StorygraphBookSyncState> {
    const [settings, book, state] = await Promise.all([
      this.settingsService.getSettings(userId),
      this.repo.findBookSyncData(userId, bookId),
      this.repo.findBookState(userId, bookId),
    ]);
    return this.toBookSyncState(bookId, settings, book, state);
  }

  async updateBookSyncState(userId: number, bookId: number, payload: UpdateStorygraphBookSyncPayload): Promise<StorygraphBookSyncState> {
    const [settings, book] = await Promise.all([this.settingsService.getSettings(userId), this.repo.findBookSyncData(userId, bookId)]);
    if (!book) return this.bookNotFoundState(bookId, settings);

    const state = await this.repo.setBookSyncOverride(
      userId,
      bookId,
      resolveStorygraphBookSyncOverrideForToggle(settings.bookSyncMode, payload.syncEnabled, this.isLibraryExcluded(settings, book)),
    );
    return this.toBookSyncState(bookId, settings, book, state);
  }

  // Clears a (possibly wrong) cached match and forces a fresh match + sync attempt, even if
  // status/progress haven't changed since the last sync.
  async rematchBook(userId: number, bookId: number): Promise<StorygraphSyncBookResult> {
    await this.repo.clearBookMatch(userId, bookId);
    return this.syncBook(userId, bookId);
  }

  // Links a book directly to a StoryGraph URL/id the user supplied, bypassing search/scoring
  // entirely - the user is telling us exactly which book is correct.
  async linkBookManually(userId: number, bookId: number, input: string): Promise<StorygraphLinkResult> {
    const cookies = await this.settingsService.getCookiesForUser(userId);
    if (!cookies) return { success: false };

    const resolved = await this.matchService.resolveManualInput(userId, cookies, input);
    if (!resolved) return { success: false };

    await this.repo.upsertBookState({
      userId,
      bookId,
      storygraphBookId: resolved.storygraphBookId,
      matchMethod: 'manual',
      matchError: null,
      lastSyncedAt: null,
    });

    await this.syncBook(userId, bookId);

    return { success: true, storygraphBookId: resolved.storygraphBookId, title: resolved.title };
  }

  async listEditions(userId: number, bookId: number): Promise<StorygraphEdition[]> {
    const cookies = await this.settingsService.getCookiesForUser(userId);
    if (!cookies) return [];

    const state = await this.repo.findBookState(userId, bookId);
    if (!state?.storygraphBookId) return [];

    return this.matchService.getEditions(userId, cookies, state.storygraphBookId);
  }

  async setEdition(userId: number, bookId: number, editionId: string): Promise<{ success: boolean }> {
    const cookies = await this.settingsService.getCookiesForUser(userId);
    if (!cookies) return { success: false };

    const state = await this.repo.findBookState(userId, bookId);
    const currentId = state?.storygraphBookId;
    if (!currentId) return { success: false };

    const switched = await this.matchService.switchEdition(userId, cookies, currentId, editionId);
    if (!switched) return { success: false };

    await this.repo.upsertBookState({
      userId,
      bookId,
      storygraphBookId: editionId,
      matchMethod: 'manual',
      matchError: null,
      lastSyncedAt: null,
    });

    await this.syncBook(userId, bookId);

    return { success: true };
  }

  async listLinkedBooks(userOrId: RequestUser | number): Promise<StorygraphLinkedBook[]> {
    const userId = this.resolveUserId(userOrId);
    const accessScope = await this.resolveAccessScope(userOrId);
    const books = await this.repo.findCurrentReadingBooks(userId, accessScope);
    const states = await this.repo.findBookStatesByBookIds(
      userId,
      books.map((book) => book.bookId),
    );
    const stateByBookId = new Map(states.map((state) => [state.bookId, state]));

    return books.map((book) => {
      const state = stateByBookId.get(book.bookId);
      return {
        bookId: book.bookId,
        title: book.title,
        authorName: book.authorName,
        storygraphBookId: state?.storygraphBookId ?? null,
        matchMethod: state?.matchMethod ?? null,
        matchError: state?.matchError ?? null,
      };
    });
  }

  async syncAll(userOrId: RequestUser | number, trigger: StorygraphSyncRunTrigger = 'manual'): Promise<number> {
    const userId = this.resolveUserId(userOrId);
    const existing = this.activeSyncs.get(userId);
    if (existing) {
      const durationMs = Date.now() - (this.passes.get(userId)?.startedAt ?? Date.now());
      this.logger.warn(
        `[storygraph.sync_all] [end] userId=${userId} runId=${existing.runId} durationMs=${durationMs} result=already_running - sync already running`,
      );
      this.emitSyncStatus(userId, existing);
      return existing.runId;
    }
    const pending = this.starting.get(userId);
    if (pending) {
      const joined = await pending.run;
      // A retry that found its paused run ended starts nothing; a manual or scheduled sync that joined it still owes one.
      if (joined || pending.trigger !== 'retry' || trigger === 'retry') return joined;
      return await this.syncAll(userOrId, trigger);
    }
    const run = this.beginSync(userOrId, userId, trigger).finally(() => this.starting.delete(userId));
    this.starting.set(userId, { trigger, run });
    return await run;
  }

  private async beginSync(userOrId: RequestUser | number, userId: number, trigger: StorygraphSyncRunTrigger): Promise<number> {
    const cookies = await this.settingsService.getCookiesForUser(userId);
    if (!cookies) return 0;

    const accessScope = await this.resolveAccessScope(userOrId);
    const settings = await this.settingsService.getSettings(userId);
    const totalBooks = await this.repo.countSyncableBooks(userId, accessScope, settings);

    const run = await this.startRun(userId, trigger, totalBooks);
    if (!run) return 0;
    const pass: Pass = {
      run,
      startedAt: Date.now(),
      cancelled: false,
      counts: { synced: 0, skipped: 0, failed: 0 },
      lastWriteAt: Date.now(),
      heldBack: null,
    };
    const status: StorygraphActiveSyncStatus = {
      runId: run.id,
      syncedBooks: 0,
      skippedBooks: 0,
      failedBooks: 0,
      processedBooks: 0,
      totalBooks,
      status: 'running',
    };
    this.activeSyncs.set(userId, status);
    this.passes.set(userId, pass);

    this.logger.log(`[storygraph.sync_all] [start] userId=${userId} runId=${run.id} totalBooks=${totalBooks} - sync all started`);
    this.emitSyncStatus(userId, status);

    this.runSyncAll(pass, cookies, accessScope, totalBooks).catch(async (err) => {
      const error = sanitizeLogValue(err instanceof Error ? err.message : String(err));
      this.logger.error(
        `[storygraph.sync_all] [fail] userId=${userId} runId=${run.id} durationMs=${Date.now() - pass.startedAt} errorClass=${err?.constructor?.name ?? 'Error'} error="${error}" - sync all crashed`,
      );
      if (this.endPass(pass)) this.emitSyncStatus(userId, null);
      await this.runs.finish(run, 'failed', 'crashed', pass.counts).catch(() => undefined);
    });

    return run.id;
  }

  /**
   * With starts serialized and no pass of this process on the account, a running row is one a crash or
   * a restart left behind: it ends as failed before the new pass starts.
   */
  private async startRun(userId: number, trigger: StorygraphSyncRunTrigger, totalBooks: number): Promise<StorygraphSyncRun | null> {
    const started = await this.runs.start(userId, trigger, totalBooks);
    if (!started.joined) return started.run;
    // A retry that meets a running row raced another start (or a cancel still ending its pass): that run is not
    // its to end. A real leftover is failed by the sweep.
    if (trigger === 'retry') return null;
    await this.runs.finish(started.run!, 'failed', 'interrupted');
    return (await this.runs.start(userId, trigger, totalBooks)).run;
  }

  /** Frees the account's slot if this pass still holds it; a newer pass keeps its own. */
  private endPass(pass: Pass): boolean {
    if (this.passes.get(pass.run.userId) !== pass) return false;
    this.passes.delete(pass.run.userId);
    this.activeSyncs.delete(pass.run.userId);
    return true;
  }

  /** Cancels the account's pass, or the run no worker drives (paused, or left running by a restart). */
  async cancelSync(userId: number): Promise<void> {
    const pass = this.passes.get(userId);
    if (pass) await this.cancelPass(pass);
    else await this.runs.cancelUnfinished({ userId });
  }

  /** Cancels one run, never a newer one of the same account; returns the status the run ends up in. */
  async cancelRun(run: Pick<StorygraphSyncRun, 'id' | 'userId' | 'status'>): Promise<StorygraphSyncRun['status']> {
    const pass = this.passes.get(run.userId);
    if (pass?.run.id === run.id) {
      await this.cancelPass(pass);
      return 'cancelled';
    }
    return (await this.runs.cancelUnfinished({ id: run.id }))?.status ?? run.status;
  }

  private async cancelPass(pass: Pass): Promise<void> {
    const userId = pass.run.userId;
    const status = this.activeSyncs.get(userId);
    pass.cancelled = true;
    this.endPass(pass);
    if (status) {
      this.emitSyncStatus(userId, { ...status, status: 'cancelled' });
      this.emitSyncStatus(userId, null);
    }
    this.logger.log(
      `[storygraph.sync_all_cancel] [end] userId=${userId} runId=${pass.run.id} durationMs=0 targetRunDurationMs=${Date.now() - pass.startedAt} status=requested - sync cancel requested`,
    );
    await this.runs.finish(pass.run, 'cancelled', null, pass.counts);
  }

  getSyncStatus(userId: number): StorygraphActiveSyncStatus | null {
    return this.activeSyncs.get(userId) ?? null;
  }

  streamSyncStatus(userId: number): Observable<StorygraphActiveSyncStatus | null> {
    return merge(
      of(this.getSyncStatus(userId)),
      this.syncStatusEvents.pipe(
        filter((event) => event.userId === userId),
        map((event) => event.status),
      ),
    ).pipe(distinctUntilChanged((prev, next) => this.isSameActiveStatus(prev, next)));
  }

  async listSyncFailures(userOrId: RequestUser | number): Promise<StorygraphSyncFailure[]> {
    const userId = this.resolveUserId(userOrId);
    const rows = await this.repo.findBooksWithSyncErrors(userId, await this.resolveAccessScope(userOrId), SYNC_FAILURE_LIST_LIMIT);
    return rows.map((row) => ({
      bookId: row.bookId,
      title: row.title ?? 'Unknown title',
      authorName: row.authorName,
      syncError: row.syncError,
      lastAttemptAt: row.lastAttemptAt?.toISOString() ?? null,
    }));
  }

  async getSyncPendingSummary(userOrId: RequestUser | number): Promise<StorygraphSyncPendingSummary> {
    const userId = this.resolveUserId(userOrId);
    const cookies = await this.settingsService.getCookiesForUser(userId);
    if (!cookies) {
      return { totalBooks: 0, pendingBooks: 0 };
    }

    const accessScope = await this.resolveAccessScope(userOrId);
    const settings = await this.settingsService.getSettings(userId);
    const [totalBooks, pendingBooks] = await Promise.all([
      this.repo.countSyncableBooks(userId, accessScope, settings),
      this.repo.countPendingSyncableBooks(userId, accessScope, settings),
    ]);

    return { totalBooks, pendingBooks };
  }

  private async runSyncAll(
    pass: Pass,
    cookies: StorygraphCookies,
    accessScope: StorygraphBookAccessScope | undefined,
    totalBooks: number,
  ): Promise<void> {
    const userId = pass.run.userId;
    const runId = pass.run.id;
    const startedAt = pass.startedAt;
    let synced = 0;
    let failed = 0;
    let skipped = 0;
    let afterBookId: number | undefined;

    while (true) {
      const settings = await this.settingsService.getSettings(userId);
      if (!settings.effectiveEnabled) {
        skipped += Math.max(0, totalBooks - (synced + skipped + failed));
        await this.emitProgress(pass, { synced, skipped, failed });
        break;
      }

      const books = await this.repo.findSyncableBooksBatch(userId, accessScope, settings, SYNC_ALL_BATCH_SIZE, afterBookId);
      if (books.length === 0) break;

      const states = await this.repo.findBookStatesByBookIds(
        userId,
        books.map((book) => book.bookId),
      );
      const stateByBookId = new Map(states.map((state) => [state.bookId, state]));

      for (const book of books) {
        afterBookId = book.bookId;

        if (pass.cancelled) {
          this.logger.log(
            `[storygraph.sync_all] [end] userId=${userId} runId=${runId} durationMs=${Date.now() - startedAt} status=cancelled - cancelled mid-run`,
          );
          return;
        }

        if (book.status === 'unread') {
          skipped++;
          await this.emitProgress(pass, { synced, skipped, failed });
          continue;
        }

        const state = stateByBookId.get(book.bookId);
        if (!this.resolveBookSyncDecision(settings, book, state, true).syncEnabled) {
          skipped++;
          await this.emitProgress(pass, { synced, skipped, failed });
          continue;
        }

        if (!this.hasChanges(book, state)) {
          skipped++;
          await this.emitProgress(pass, { synced, skipped, failed });
          continue;
        }

        let result: StorygraphSyncBookResult;
        try {
          result = await this.syncSingleBook(userId, cookies, book, state);
        } catch (err) {
          if (!(err instanceof StorygraphBlockedError)) throw err;
          // A cancel that landed while this book waited on StoryGraph stays final.
          if (!pass.cancelled) await this.pauseRun(pass, err, { synced, skipped, failed });
          return;
        }
        if (result === 'synced') synced++;
        else if (result === 'skipped') skipped++;
        else failed++;

        await this.emitProgress(pass, { synced, skipped, failed });
      }
    }

    // Handle cancel requested after the last book was processed (loop exited without hitting the top check)
    if (pass.cancelled) {
      this.logger.log(
        `[storygraph.sync_all] [end] userId=${userId} runId=${runId} durationMs=${Date.now() - startedAt} status=cancelled - cancelled after last book`,
      );
      return;
    }

    await this.repo.updateLastSyncedAt(userId, new Date());
    if (pass.cancelled) return;
    await this.runs.finish(pass.run, 'completed', null, { synced, skipped, failed });
    if (pass.heldBack) await this.runs.pause(userId, pass.heldBack);
    const durationMs = Date.now() - startedAt;
    this.logger.log(
      `[storygraph.sync_all] [end] userId=${userId} runId=${runId} durationMs=${durationMs} syncedBooks=${synced} failedBooks=${failed} skippedBooks=${skipped} - sync all completed`,
    );

    const current = this.activeSyncs.get(userId);
    if (!this.endPass(pass)) return;
    if (current) this.emitSyncStatus(userId, { ...current, status: 'completed' });
    this.emitSyncStatus(userId, null);
  }

  /** The books left are still pending, so the retry after the pause picks them up where this run stopped. */
  private async pauseRun(pass: Pass, err: StorygraphBlockedError, counts: StorygraphSyncCounts): Promise<void> {
    const userId = pass.run.userId;
    const retryAt = this.retryDate(err);
    await this.runs.pauseRun(pass.run, retryAt, counts);
    const current = this.activeSyncs.get(userId);
    this.logger.warn(
      `[storygraph.sync_all] [end] userId=${userId} runId=${pass.run.id} durationMs=${Date.now() - pass.startedAt} processedBooks=${current?.processedBooks ?? 0} status=paused retryAt=${retryAt.toISOString()} - StoryGraph bot check, sync paused`,
    );
    if (!this.endPass(pass)) return;
    if (current) this.emitSyncStatus(userId, { ...current, status: 'paused' });
    this.emitSyncStatus(userId, null);
  }

  private retryDate(err: StorygraphBlockedError): Date {
    return err.retryAt ? new Date(err.retryAt) : new Date(Date.now() + STORYGRAPH_BLOCK_BASE_PAUSE_MS);
  }

  private async emitProgress(pass: Pass, counts: StorygraphSyncCounts): Promise<void> {
    const userId = pass.run.userId;
    if (this.passes.get(userId) !== pass) return;
    pass.counts = counts;
    if (Date.now() - pass.lastWriteAt >= PROGRESS_WRITE_MS) {
      pass.lastWriteAt = Date.now();
      await this.runs.progress(pass.run, counts);
    }
    const activeStatus = this.activeSyncs.get(userId);
    if (!activeStatus) {
      this.emitSyncStatus(userId, null);
      return;
    }
    // Emit a fresh snapshot: mutating the stored object in place would make the stream's
    // distinctUntilChanged compare an object against itself and drop every progress update.
    const next: StorygraphActiveSyncStatus = {
      ...activeStatus,
      syncedBooks: counts.synced,
      skippedBooks: counts.skipped,
      failedBooks: counts.failed,
      processedBooks: counts.synced + counts.skipped + counts.failed,
    };
    this.activeSyncs.set(userId, next);
    this.emitSyncStatus(userId, next);
  }

  private async syncSingleBook(
    userId: number,
    cookies: StorygraphCookies,
    book: BookSyncData,
    initialState?: StorygraphBookStateSnapshot,
  ): Promise<StorygraphSyncBookResult> {
    const startedAt = Date.now();

    const storygraphStatus = STATUS_MAP[book.status as ReadStatus];
    if (!storygraphStatus) {
      await this.repo.upsertBookState({
        userId,
        bookId: book.bookId,
        syncError: `no_status_mapping:${book.status}`,
        ...this.buildAttemptSnapshot(book),
      });
      return 'skipped';
    }

    const match = await this.matchService.matchBook(userId, cookies, book);
    if (!match) {
      const state = initialState ?? (await this.repo.findBookState(userId, book.bookId));
      await this.repo.upsertBookState({
        userId,
        bookId: book.bookId,
        storygraphBookId: state?.storygraphBookId ?? null,
        syncError: 'no_match',
        ...this.buildAttemptSnapshot(book),
      });
      this.logger.warn(
        `[storygraph.sync_book] [fail] userId=${userId} bookId=${book.bookId} durationMs=${Date.now() - startedAt} errorClass=MatchError error="no_match" - StoryGraph book match not found`,
      );
      return 'skipped';
    }

    try {
      await this.updateStatus(userId, cookies, match.storygraphBookId, storygraphStatus);

      // StoryGraph's read transition logs the remaining pages. A subsequent progress update
      // would create another journal entry for the full page count.
      if (book.progress != null && storygraphStatus !== STORYGRAPH_STATUS.READ) {
        await this.updateProgress(userId, cookies, match.storygraphBookId, book.progress);
      }

      await this.repo.upsertBookState({
        userId,
        bookId: book.bookId,
        storygraphBookId: match.storygraphBookId,
        matchMethod: match.matchMethod,
        matchError: null,
        syncError: null,
        lastSyncedAt: new Date(),
        lastSyncedStatus: book.status,
        lastSyncedProgress: book.progress,
      });

      this.logger.log(
        `[storygraph.sync_book] [end] userId=${userId} bookId=${book.bookId} storygraphBookId=${match.storygraphBookId} durationMs=${Date.now() - startedAt} matchMethod=${match.matchMethod} status=${storygraphStatus} - synced`,
      );
      return 'synced';
    } catch (err) {
      if (err instanceof StorygraphBlockedError) throw err;
      const errorClass = err instanceof Error ? err.constructor.name : 'Error';
      const error = sanitizeLogValue(err instanceof Error ? err.message : String(err));
      this.logger.error(
        `[storygraph.sync_book] [fail] userId=${userId} bookId=${book.bookId} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${error}" - sync failed`,
      );
      await this.repo.upsertBookState({
        userId,
        bookId: book.bookId,
        storygraphBookId: match.storygraphBookId,
        matchMethod: match.matchMethod,
        syncError: error,
      });
      return 'failed';
    }
  }

  private async fetchBookPage(userId: number, cookies: StorygraphCookies, storygraphBookId: string): Promise<{ html: string; csrf: string }> {
    const response = await this.client.get(userId, cookies, `/books/${storygraphBookId}`);
    if (response.redirectedToSignIn) {
      throw new Error('storygraph_session_expired');
    }
    const csrf = this.client.extractCsrfToken(response.html);
    if (!csrf) {
      throw new Error('missing_csrf_token');
    }
    return { html: response.html, csrf };
  }

  private async updateStatus(userId: number, cookies: StorygraphCookies, storygraphBookId: string, status: string): Promise<void> {
    const { html, csrf } = await this.fetchBookPage(userId, cookies, storygraphBookId);
    const currentStatus = this.extractCurrentStatus(html);
    if (this.statusesMatch(currentStatus, status)) return;

    const response = await this.client.post(userId, cookies, `/update-status.js?book_id=${storygraphBookId}&status=${status}`, {}, csrf);

    if (isSuccessStatus(response.status) && !response.redirectedToSignIn) return;

    if (status === STORYGRAPH_STATUS.CURRENTLY_READING) {
      const retry = await this.client.post(
        userId,
        cookies,
        `/update-status.js?book_id=${storygraphBookId}&status=${STORYGRAPH_STATUS.REREADING}`,
        {},
        csrf,
      );
      if (isSuccessStatus(retry.status) && !retry.redirectedToSignIn) return;
      throw new Error(`status_update_failed:${retry.status}`);
    }

    throw new Error(`status_update_failed:${response.status}`);
  }

  private extractCurrentStatus(html: string): string | null {
    const $ = cheerio.load(html);
    const label = $('.read-status-label').first().text().trim();
    return label ? label.toLowerCase().replace(/\s+/g, '-') : null;
  }

  private statusesMatch(currentStatus: string | null, requestedStatus: string): boolean {
    if (currentStatus === requestedStatus) return true;
    return (
      (currentStatus === STORYGRAPH_STATUS.CURRENTLY_READING || currentStatus === STORYGRAPH_STATUS.REREADING) &&
      (requestedStatus === STORYGRAPH_STATUS.CURRENTLY_READING || requestedStatus === STORYGRAPH_STATUS.REREADING)
    );
  }

  private async updateProgress(userId: number, cookies: StorygraphCookies, storygraphBookId: string, progress: number): Promise<void> {
    const { html, csrf } = await this.fetchBookPage(userId, cookies, storygraphBookId);
    const bookNumOfPages = this.extractBookNumOfPages(html);

    const response = await this.client.post(
      userId,
      cookies,
      '/update-progress',
      {
        'read_status[progress_number]': String(Math.round(progress)),
        'read_status[progress_type]': 'percentage',
        'read_status[book_num_of_pages]': bookNumOfPages,
        book_id: storygraphBookId,
        on_book_page: 'true',
      },
      csrf,
    );

    if (isSuccessStatus(response.status) && !response.redirectedToSignIn) return;
    if (response.redirectedToSignIn) {
      throw new Error('storygraph_session_expired');
    }
    throw new Error(`progress_update_failed:${response.status}`);
  }

  private extractBookNumOfPages(html: string): string {
    const $ = cheerio.load(html);
    const value = $('input[name="read_status[book_num_of_pages]"]').attr('value');
    return value ?? '0';
  }

  private hasChanges(book: BookSyncData, state: StorygraphBookStateSnapshot): boolean {
    if (!state?.lastSyncedAt) return true;
    if (book.status !== state.lastSyncedStatus) return true;
    if (book.progress !== state.lastSyncedProgress) return true;
    return false;
  }

  private toBookSyncState(
    bookId: number,
    settings: StorygraphSettings,
    book: BookSyncData | null,
    state: StorygraphBookStateSnapshot,
  ): StorygraphBookSyncState {
    if (!book) return this.bookNotFoundState(bookId, settings, state);

    const decision = this.resolveBookSyncDecision(settings, book, state);
    return {
      bookId,
      syncOverride: normalizeStorygraphBookSyncOverride(state),
      syncEnabled: decision.syncEnabled,
      canSyncNow: decision.syncEnabled && this.hasChanges(book, state),
      effectiveReason: decision.effectiveReason,
      lastSyncedAt: state?.lastSyncedAt?.toISOString() ?? null,
      syncError: state?.syncError ?? null,
    };
  }

  private bookNotFoundState(bookId: number, settings: StorygraphSettings, state?: StorygraphBookStateSnapshot): StorygraphBookSyncState {
    const effectiveReason = settings.effectiveEnabled ? 'unsupported_status' : (settings.disabledReason ?? 'global_disabled');
    return {
      bookId,
      syncOverride: normalizeStorygraphBookSyncOverride(state),
      syncEnabled: false,
      canSyncNow: false,
      effectiveReason,
      lastSyncedAt: state?.lastSyncedAt?.toISOString() ?? null,
      syncError: state?.syncError ?? null,
    };
  }

  private resolveBookSyncDecision(
    settings: StorygraphSettings,
    book: BookSyncData,
    state: StorygraphBookStateSnapshot,
    allowUnsupportedStatus = false,
  ): { syncEnabled: boolean; effectiveReason: StorygraphBookSyncEffectiveReason | null } {
    if (allowUnsupportedStatus && !STATUS_MAP[book.status as ReadStatus] && book.status !== 'unread') {
      const syncOverride = normalizeStorygraphBookSyncOverride(state);
      if (!settings.effectiveEnabled) return { syncEnabled: false, effectiveReason: settings.disabledReason ?? 'global_disabled' };
      if (syncOverride === 'excluded') return { syncEnabled: false, effectiveReason: 'excluded' };
      if (syncOverride === 'included') return { syncEnabled: true, effectiveReason: null };
      if (this.isLibraryExcluded(settings, book)) return { syncEnabled: false, effectiveReason: 'library_excluded' };
      if (settings.bookSyncMode === 'all_eligible') return { syncEnabled: true, effectiveReason: null };
      return { syncEnabled: false, effectiveReason: 'not_selected' };
    }

    return resolveStorygraphBookSyncDecision({
      settings,
      status: book.status,
      syncOverride: normalizeStorygraphBookSyncOverride(state),
      libraryExcluded: this.isLibraryExcluded(settings, book),
    });
  }

  private isLibraryExcluded(settings: StorygraphSettings, book: BookSyncData): boolean {
    return settings.excludedLibraryIds.includes(book.libraryId);
  }

  private buildAttemptSnapshot(book: BookSyncData) {
    return {
      lastSyncedAt: new Date(),
      lastSyncedStatus: book.status,
      lastSyncedProgress: book.progress,
    };
  }

  private isSameActiveStatus(prev: StorygraphActiveSyncStatus | null, next: StorygraphActiveSyncStatus | null): boolean {
    if (prev === next) return true;
    if (!prev || !next) return false;
    return (
      prev.runId === next.runId &&
      prev.status === next.status &&
      prev.syncedBooks === next.syncedBooks &&
      prev.skippedBooks === next.skippedBooks &&
      prev.failedBooks === next.failedBooks &&
      prev.processedBooks === next.processedBooks &&
      prev.totalBooks === next.totalBooks
    );
  }

  private emitSyncStatus(userId: number, status: StorygraphActiveSyncStatus | null): void {
    this.syncStatusEvents.next({ userId, status });
  }

  private resolveUserId(userOrId: RequestUser | number): number {
    return typeof userOrId === 'number' ? userOrId : userOrId.id;
  }

  private async resolveAccessScope(userOrId: RequestUser | number): Promise<StorygraphBookAccessScope | undefined> {
    if (typeof userOrId === 'number') return undefined;

    return {
      accessibleLibraryIds: await this.libraryService.findAccessibleLibraryIds(userOrId),
      contentFilters: userOrId.isSuperuser ? undefined : userOrId.contentFilters,
    };
  }
}
