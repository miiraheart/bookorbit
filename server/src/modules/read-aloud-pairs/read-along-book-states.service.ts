import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import type { ReadAlongBookStatesResponse, ReadAlongStatesRefreshTrigger } from '@bookorbit/types';

import { SystemCron } from '../../common/decorators/system-cron.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { JobChangesService } from '../jobs/job-changes.service';
import { LibraryService } from '../library/library.service';
import { ReadAlongMatchIndex } from './read-aloud-match-index';
import { ReadAloudMatchIndexRepository } from './read-aloud-match-index.repository';
import { evaluateReadAlong } from './read-aloud-pair-evaluate';
import { ReadAloudPairsRepository } from './read-aloud-pairs.repository';
import { buildReadAlongBookStates, readAlongStatesForUser } from './read-along-book-states.builder';
import { ReadAlongBookStatesRepository } from './read-along-book-states.repository';
import { ReadAlongStateRefreshesRepository, type StateRefreshRow } from './read-along-state-refreshes.repository';

export const READ_ALONG_BOOK_STATES_BOOT_DELAY_MS = 30_000;

/**
 * Keeps the read-along state of every book in `app_settings`, where library filters read it in SQL.
 * Refreshed after boot, every five minutes and after every pair write; a refresh asked for while
 * one runs makes that one run once more, and a failed one keeps the last snapshot. Each refresh is
 * a run row on the Jobs page: the one asked for meanwhile waits there as the single queued row.
 */
@Injectable()
export class ReadAlongBookStatesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ReadAlongBookStatesService.name);
  /** Taken before any boot hook runs, so the boot sweep never fails a refresh this server started. */
  private readonly startedAt = new Date();
  private running: Promise<void> | null = null;
  private again = false;
  /** The queued row written for a refresh asked for while one ran, awaited before the rerun claims it. */
  private pendingEnqueue: Promise<unknown> = Promise.resolve();
  private bootTimer: ReturnType<typeof setTimeout> | null = null;
  private stopListening: (() => void) | null = null;

  constructor(
    private readonly pairs: ReadAloudPairsRepository,
    private readonly index: ReadAlongMatchIndex,
    private readonly files: ReadAloudMatchIndexRepository,
    private readonly store: ReadAlongBookStatesRepository,
    private readonly libraries: LibraryService,
    private readonly runs: ReadAlongStateRefreshesRepository,
    private readonly jobChanges: JobChangesService,
  ) {}

  onApplicationBootstrap(): void {
    this.stopListening = this.index.onInvalidate(() => void this.refresh('pair-write'));
    void this.failInterrupted(this.startedAt);
    this.bootTimer = setTimeout(() => void this.refresh('boot'), READ_ALONG_BOOK_STATES_BOOT_DELAY_MS);
    this.bootTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.bootTimer) clearTimeout(this.bootTimer);
    this.stopListening?.();
  }

  @SystemCron(CronExpression.EVERY_5_MINUTES)
  scheduledRefresh(): Promise<void> {
    return this.refresh('schedule');
  }

  refresh(trigger: ReadAlongStatesRefreshTrigger = 'pair-write'): Promise<void> {
    if (this.running) {
      this.again = true;
      this.pendingEnqueue = this.runs
        .enqueue(trigger)
        .then((queued) => {
          if (queued) this.changed();
        })
        .catch((error: unknown) => this.warnRun('enqueue', null, error));
      return this.running;
    }
    this.running = this.drain(trigger).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Retries a failed refresh from the Jobs area: it leaves the Failed list and a new one runs. Null when it is not a failed one. */
  async retry(refreshId: number): Promise<StateRefreshRow | null> {
    const row = await this.runs.dismissFailed(refreshId);
    if (!row) return null;
    this.changed();
    void this.refresh('retry');
    return row;
  }

  /** Waits for a refresh in flight, so a read right after a pair write sees it. */
  async forUser(user: RequestUser): Promise<ReadAlongBookStatesResponse> {
    if (this.running) await this.running;
    const libraryIds = await this.libraries.findAccessibleLibraryIds(user);
    const [snapshot, visible] = await Promise.all([this.store.read(), this.files.visibleBookIds(user, libraryIds)]);
    return readAlongStatesForUser(snapshot, visible);
  }

  private async drain(first: ReadAlongStatesRefreshTrigger): Promise<void> {
    let trigger = first;
    do {
      this.again = false;
      await this.pendingEnqueue;
      await this.refreshOnce(trigger);
      trigger = 'pair-write';
    } while (this.again);
  }

  /**
   * A refresh still running from before `before` is dead: at boot, one the last server left; when a refresh
   * starts, one whose end could not be written, since refreshes here run one at a time. Failed, never left running.
   */
  private async failInterrupted(before: Date): Promise<void> {
    try {
      const count = await this.runs.failInterrupted(before);
      if (count > 0) {
        this.logger.warn(
          `[read_aloud.book_states] [fail] count=${count} errorClass=Interrupted error="server stopped" - refreshes left running marked failed`,
        );
        this.changed();
      }
    } catch (error) {
      this.warnRun('sweep', null, error);
    }
  }

  /** Starts the run row; a refresh still happens when the row cannot be written, it is only not shown. */
  private async startRun(trigger: ReadAlongStatesRefreshTrigger): Promise<StateRefreshRow | null> {
    await this.failInterrupted(new Date());
    try {
      const run = await this.runs.start(trigger);
      this.changed();
      return run;
    } catch (error) {
      this.warnRun('start', null, error);
      return null;
    }
  }

  private async endRun(run: StateRefreshRow | null, end: () => Promise<void>): Promise<void> {
    if (!run) return;
    try {
      await end();
      await this.runs.prune(new Date());
    } catch (error) {
      this.warnRun('end', run.id, error);
    }
    this.changed();
  }

  private changed(): void {
    this.jobChanges.notify({ type: 'read-along-states', ownerId: null, state: true });
  }

  private warnRun(step: string, runId: number | null, error: unknown): void {
    this.logger.warn(
      `[read_aloud.book_states_run] [fail] runId=${runId ?? 'none'} step=${step} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - refresh run row not written`,
    );
  }

  /** Before each refresh, so a pair never outlives its audiobook's record. */
  /** Never stops the refresh: a failed prune is logged and the states are built from the store as it is. */
  private async pruneGoneAudiobooks(): Promise<void> {
    const startedAt = Date.now();
    let result: Awaited<ReturnType<ReadAloudPairsRepository['pruneGoneAudiobooks']>>;
    try {
      result = await this.pairs.pruneGoneAudiobooks();
    } catch (err) {
      this.logger.warn(
        `[read_aloud.pairs_prune] [fail] durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - pairs not pruned, states refreshed anyway`,
      );
      return;
    }
    const { removed, moved } = result;
    if (removed.length === 0 && moved.length === 0) return;
    this.logger.log(
      `[read_aloud.pairs_prune] [end] removed=${removed.length} moved=${moved.length} removedPairs=${removed.map((pair) => `${pair.audiobookBookId}:${pair.ebookBookId}:${pair.ebookFileId}`).join(',')} movedIds=${moved.map(([from, to]) => `${from}>${to}`).join(',')} - pairs of deleted or merged audiobooks cleaned up`,
    );
  }

  private async refreshOnce(trigger: ReadAlongStatesRefreshTrigger): Promise<void> {
    const event = 'read_aloud.book_states';
    const startedAt = Date.now();
    const run = await this.startRun(trigger);
    try {
      await this.pruneGoneAudiobooks();
      const view = await this.index.forAll();
      const [resolved, evaluated, narrated] = await Promise.all([
        this.pairs.resolvePairs(),
        evaluateReadAlong(this.pairs, this.files, view, view.audio),
        this.files.findNarratedBookIds(),
      ]);
      const snapshot = buildReadAlongBookStates(resolved, evaluated, narrated);
      await this.store.write(snapshot);
      await this.endRun(run, () =>
        this.runs.complete(run!.id, { pairs: snapshot.pairs.length, suggestions: snapshot.suggestions.length, built: snapshot.built.length }),
      );
      this.logger.debug(
        `[${event}] [end] durationMs=${Date.now() - startedAt} pairs=${snapshot.pairs.length} suggestions=${snapshot.suggestions.length} built=${snapshot.built.length} - read-along book states refreshed`,
      );
    } catch (err) {
      const errorClass = err instanceof Error ? err.name : 'Error';
      const errorMessage = sanitizeLogValue(err instanceof Error ? err.message : String(err));
      this.logger.warn(
        `[${event}] [fail] durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${errorMessage}" - kept the last read-along book states`,
      );
      await this.endRun(run, () => this.runs.fail(run!.id, 'error', errorMessage));
    }
  }
}
