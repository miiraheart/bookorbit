import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { GoodreadsSyncRun, GoodreadsSyncRunTrigger } from '../../db/schema';
import {
  DiscoverChallengeError,
  DiscoverFetcher,
  DiscoverRequestCapError,
  DiscoverThrottledError,
  defaultFetchDeps,
  type DiscoverFetchDeps,
} from '../goodreads-http/discover-fetcher';
import { DiscoverPace, DiscoverPausedError } from '../goodreads-http/discover-pace';
import { GOODREADS_PAUSE_MS, GOODREADS_POLITENESS } from '../goodreads-http/goodreads-http.config';
import { readList, type ListedBook } from './goodreads-list-reader';
import { GoodreadsMatchingRepository } from './goodreads-matching.repository';
import type { GoodreadsSyncProgress } from './goodreads-sync-runs.repository';
import { GoodreadsSyncRunsService } from './goodreads-sync-runs.service';
import { GoodreadsRepository, type GoodreadsSourceRow, type IncomingItem } from './goodreads.repository';
import { pushVerdict } from './goodreads-push-verdict';

const HEARTBEAT_MS = 15_000;
/** One followed list read whole: up to 30 pages, with room for the waits a throttle asks. */
const REQUESTS_PER_SOURCE = 40;

/** Why one source could not be read; stable words the Jobs page and the Goodreads page translate. */
export type GoodreadsSourceError = 'not_found' | 'parse_suspect' | 'budget_exceeded' | 'unreachable';

/** The pass stops as a whole: Goodreads asked for a pause, or the pause was already on. */
class PassPaused extends Error {
  constructor(readonly retryAt: number) {
    super('Goodreads asked for a pause');
  }
}

function errorText(err: unknown): string {
  return sanitizeLogValue(err instanceof Error ? err.message : String(err));
}

/**
 * The in-app Goodreads sync: one pass per account over the sources the app reads (followed Listopia
 * lists for now), through the shared fetcher and pace, never a proxy. Each source's books replace its
 * stored ones in one transaction, with its library copies matched in the account's own libraries.
 */
@Injectable()
export class GoodreadsSyncService implements OnModuleInit {
  private readonly logger = new Logger(GoodreadsSyncService.name);
  private readonly live = new Map<number, AbortController>();
  /** Swapped in tests so nothing leaves the box. */
  fetchDeps: DiscoverFetchDeps = defaultFetchDeps;

  constructor(
    private readonly sources: GoodreadsRepository,
    private readonly matching: GoodreadsMatchingRepository,
    private readonly runs: GoodreadsSyncRunsService,
    private readonly pace: DiscoverPace,
    private readonly scope: LibraryScopeService,
  ) {}

  onModuleInit(): void {
    this.runs.trackLiveRuns(() => [...this.live.keys()]);
  }

  /** The sources of an account the app reads. */
  private async appSources(userId: number): Promise<GoodreadsSourceRow[]> {
    return (await this.sources.sources(userId)).filter((source) => source.syncEngine === 'app' && source.enabled && source.kind === 'list');
  }

  /**
   * Starts a pass for the account, or notes the request on the pass already running so another pass
   * follows it. Returns the run, or null when the account has no source the app reads. The pass goes
   * on in the background.
   */
  async request(userId: number, trigger: GoodreadsSyncRunTrigger): Promise<GoodreadsSyncRun | null> {
    const targets = await this.appSources(userId);
    if (targets.length === 0) return null;
    const { run, joined } = await this.runs.start(userId, trigger, targets.length);
    if (!joined) {
      void this.pass(run, targets).catch(async (err) => {
        this.logger.error(
          `[goodreads.sync_pass] [fail] runId=${run.id} userId=${userId} errorClass=${err instanceof Error ? err.constructor.name : 'Error'} error="${errorText(err)}" - goodreads sync pass could not record its end`,
        );
        await this.runs.finish(run, 'failed', 'crashed', { sourcesDone: 0, sourcesFailed: 0, itemsRead: 0 }).catch(() => undefined);
      });
    }
    return run;
  }

  /** The account's newest pass, for the Goodreads page. */
  async latestRun(userId: number): Promise<GoodreadsSyncRun | null> {
    return await this.runs.latest(userId);
  }

  /** Stops a pass driven here at its next source; a pass driven nowhere (paused, or left by a restart) ends at once. */
  async cancel(run: GoodreadsSyncRun): Promise<'cancelled' | 'stopping' | null> {
    const controller = this.live.get(run.id);
    if (controller) {
      controller.abort();
      return 'stopping';
    }
    return (await this.runs.cancelUnfinished(run)) ? 'cancelled' : null;
  }

  /** Paused passes whose wait is over start again from their first source. */
  async resumeDue(now = new Date()): Promise<number> {
    const due = await this.runs.duePaused(now);
    for (const run of due) {
      // An account left with no source the app reads has nothing to resume: its paused pass ends.
      if ((await this.request(run.userId, run.trigger)) === null) await this.runs.cancelUnfinished(run);
    }
    return due.length;
  }

  private async pass(run: GoodreadsSyncRun, targets: GoodreadsSourceRow[]): Promise<void> {
    const controller = new AbortController();
    this.live.set(run.id, controller);
    // A missed beat is harmless: the next one, or the end of the pass, writes the row again.
    const beat = setInterval(() => void this.runs.heartbeat(run).catch(() => undefined), HEARTBEAT_MS);
    const startedAt = Date.now();
    const progress: GoodreadsSyncProgress = { sourcesDone: 0, sourcesFailed: 0, itemsRead: 0 };
    this.logger.log(
      `[goodreads.sync_pass] [start] runId=${run.id} userId=${run.userId} trigger=${run.trigger} sources=${targets.length} - goodreads sync pass started`,
    );
    let ending: { status: 'completed' | 'failed' | 'cancelled'; errorCode: string | null } = { status: 'completed', errorCode: null };
    try {
      const libraryIds = await this.scope.visibleIdsOrAllForUserId(run.userId);
      for (const source of targets) {
        if (controller.signal.aborted) {
          ending = { status: 'cancelled', errorCode: null };
          break;
        }
        const read = await this.readSource(source, libraryIds);
        progress.sourcesDone += 1;
        if (read.error) progress.sourcesFailed += 1;
        progress.itemsRead += read.items;
        await this.runs.progress(run, progress);
      }
      if (ending.status === 'completed' && progress.sourcesFailed === targets.length) ending = { status: 'failed', errorCode: 'all_sources_failed' };
    } catch (err) {
      if (err instanceof PassPaused) {
        await this.runs.pauseRun(run, new Date(err.retryAt), progress);
        this.logger.warn(
          `[goodreads.sync_pass] [end] runId=${run.id} userId=${run.userId} durationMs=${Date.now() - startedAt} paused=true - goodreads asked for a pause`,
        );
        return;
      }
      ending = { status: 'failed', errorCode: 'crashed' };
      this.logger.error(
        `[goodreads.sync_pass] [fail] runId=${run.id} userId=${run.userId} durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.constructor.name : 'Error'} error="${errorText(err)}" - goodreads sync pass failed`,
      );
    } finally {
      clearInterval(beat);
      this.live.delete(run.id);
    }
    const ended = await this.runs.finish(run, ending.status, ending.errorCode, progress);
    this.logger.log(
      `[goodreads.sync_pass] [end] runId=${run.id} userId=${run.userId} durationMs=${Date.now() - startedAt} status=${ending.status} sourcesDone=${progress.sourcesDone} sourcesFailed=${progress.sourcesFailed} items=${progress.itemsRead} - goodreads sync pass ended`,
    );
    if (ended?.againRequestedAt && ending.status !== 'cancelled') await this.request(run.userId, 'manual');
  }

  /** One source read and stored. A failure of the source is recorded on it; a pause stops the whole pass. */
  private async readSource(source: GoodreadsSourceRow, libraryIds: number[] | null): Promise<{ items: number; error: GoodreadsSourceError | null }> {
    const now = Date.now();
    if (this.pace.isPaused(now)) throw new PassPaused(this.pace.pausedUntil);
    const fetcher = new DiscoverFetcher(this.fetchDeps, { ...GOODREADS_POLITENESS, maxRequestsPerRun: REQUESTS_PER_SOURCE }, this.pace);
    try {
      const list = await readList(fetcher, source.ref ?? '');
      if (list === null) return await this.fail(source, 'not_found');
      // A page that parsed to no books is far more likely a changed page than a list emptied on Goodreads.
      if (list.books.length === 0) return await this.fail(source, 'parse_suspect');
      const copies = await this.matching.match(list.books, libraryIds);
      const items = list.books.map((book) => this.item(book, copies.get(book.goodreadsId) ?? []));
      const verdict = await this.sources.replaceSource(
        source.id,
        source.userId,
        items,
        new Date(),
        (activeBefore) => pushVerdict(activeBefore, items.length, false),
        {
          lastErrorCode: list.complete ? null : 'list_partial',
          lastErrorMessage: null,
          lastErrorAt: list.complete ? null : new Date(),
        },
      );
      if (verdict === 'refused') return await this.fail(source, 'parse_suspect');
      if (list.name) await this.sources.adoptName(source.id, list.name.slice(0, 120));
      return { items: items.length, error: null };
    } catch (err) {
      if (err instanceof DiscoverChallengeError || err instanceof DiscoverThrottledError) {
        this.pace.pause(Date.now() + GOODREADS_PAUSE_MS);
        throw new PassPaused(this.pace.pausedUntil);
      }
      if (err instanceof DiscoverPausedError) throw new PassPaused(err.until);
      if (err instanceof DiscoverRequestCapError) return await this.fail(source, 'budget_exceeded');
      this.logger.warn(
        `[goodreads.sync_source] [fail] sourceId=${source.id} userId=${source.userId} durationMs=${Date.now() - now} errorClass=${err instanceof Error ? err.constructor.name : 'Error'} error="${errorText(err)}" - goodreads source not read`,
      );
      return await this.fail(source, 'unreachable');
    }
  }

  private async fail(source: GoodreadsSourceRow, code: GoodreadsSourceError): Promise<{ items: number; error: GoodreadsSourceError }> {
    await this.sources.updateSource(source.id, { lastErrorCode: code, lastErrorMessage: null, lastErrorAt: new Date() });
    return { items: 0, error: code };
  }

  private item(book: ListedBook, bookIds: number[]): IncomingItem {
    return {
      key: book.goodreadsId,
      goodreadsId: book.goodreadsId,
      title: book.title.slice(0, 500),
      authors: book.authors.slice(0, 20),
      rating: null,
      isbn13: null,
      coverUrl: book.coverUrl,
      readAt: null,
      shelves: ['list'],
      bookIds,
    };
  }
}
