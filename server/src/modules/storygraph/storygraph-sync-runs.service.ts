import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { StorygraphSyncRun, StorygraphSyncRunTrigger } from '../../db/schema';
import { JobChangesService } from '../jobs/job-changes.service';
import { StorygraphSyncRunsRepository, type StorygraphSyncCounts } from './storygraph-sync-runs.repository';

export const STORYGRAPH_SYNC_JOB_TYPE = 'storygraph-sync' as const;
/** A pass writes a heartbeat as it goes; a running row no live worker owns and silent this long is dead. */
export const STORYGRAPH_RUN_STALE_MS = 10 * 60_000;
const SWEEP_EVERY_MS = 5 * 60_000;

type RunRef = Pick<StorygraphSyncRun, 'id' | 'userId'>;

/**
 * Where a sync pass moves between states. A pass starts running (or resumes the account's paused run),
 * reports its books, and ends completed, failed or cancelled; StoryGraph's bot check parks it as paused
 * until the pause ends. Every move is a guarded row update, and the Jobs page hears of each one.
 */
@Injectable()
export class StorygraphSyncRunsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StorygraphSyncRunsService.name);
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private liveRunIds: () => readonly number[] = () => [];

  constructor(
    private readonly runs: StorygraphSyncRunsRepository,
    private readonly changes: JobChangesService,
  ) {}

  /** No pass survives a restart, so at boot every running row is dead; later sweeps spare the passes still working. */
  async onModuleInit(): Promise<void> {
    await this.sweep(Date.now(), 0);
    this.sweepTimer = setInterval(() => void this.sweep(), SWEEP_EVERY_MS);
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }

  /** The runs a worker of this process is driving, which a slow StoryGraph must not get swept as dead. */
  trackLiveRuns(provider: () => readonly number[]): void {
    this.liveRunIds = provider;
  }

  async start(userId: number, trigger: StorygraphSyncRunTrigger, totalBooks: number): Promise<{ run: StorygraphSyncRun | null; joined: boolean }> {
    const started = await this.runs.start(userId, trigger, totalBooks);
    if (started.run && !started.joined) this.notify(userId, true);
    return started;
  }

  async progress(run: RunRef, counts: StorygraphSyncCounts): Promise<void> {
    await this.runs.progress(run.id, counts);
    this.notify(run.userId, false);
  }

  async finish(
    run: RunRef,
    status: 'completed' | 'failed' | 'cancelled',
    errorCode: string | null = null,
    counts?: StorygraphSyncCounts,
  ): Promise<void> {
    if (await this.runs.finish(run.id, status, errorCode, counts)) this.notify(run.userId, true);
  }

  async pauseRun(run: RunRef, retryAt: Date, counts: StorygraphSyncCounts): Promise<void> {
    if (await this.runs.pauseRun(run.id, retryAt, counts)) this.notify(run.userId, true);
  }

  async pause(userId: number, retryAt: Date): Promise<void> {
    await this.runs.pause(userId, retryAt);
    this.notify(userId, true);
  }

  async pausedUserIds(): Promise<number[]> {
    return await this.runs.pausedUserIds();
  }

  /** A paused run whose account can no longer sync (disconnected, permission taken away) ends instead of waiting forever. */
  async cancelPaused(userId: number, errorCode: string): Promise<void> {
    if (await this.runs.cancelPaused(userId, errorCode)) this.notify(userId, true);
  }

  /** Cancels a run no worker drives; returns the row as it now stands, or null when it no longer exists. */
  async cancelUnfinished(where: { id: number } | { userId: number }): Promise<StorygraphSyncRun | null> {
    const cancelled = await this.runs.cancelUnfinished(where);
    if (cancelled) {
      this.notify(cancelled.userId, true);
      return cancelled;
    }
    return 'id' in where ? ((await this.runs.findByIds([where.id]))[0] ?? null) : null;
  }

  async findByIds(ids: readonly number[]): Promise<StorygraphSyncRun[]> {
    return await this.runs.findByIds(ids);
  }

  async dismiss(run: RunRef): Promise<StorygraphSyncRun | null> {
    const dismissed = await this.runs.dismiss(run.id);
    if (dismissed) this.notify(run.userId, true);
    return dismissed;
  }

  async sweep(now = Date.now(), staleMs = STORYGRAPH_RUN_STALE_MS): Promise<number> {
    const startedAt = Date.now();
    try {
      const failed = await this.runs.failStale(new Date(now - staleMs), this.liveRunIds());
      for (const run of failed) this.notify(run.userId, true);
      if (failed.length > 0) {
        this.logger.warn(
          `[storygraph.sync_run_sweep] [end] durationMs=${Date.now() - startedAt} failedRuns=${failed.length} runIds=${failed.map((run) => run.id).join(',')} - runs that stopped reporting marked failed`,
        );
      }
      return failed.length;
    } catch (err) {
      const errorClass = err instanceof Error ? err.constructor.name : 'Error';
      const error = sanitizeLogValue(err instanceof Error ? err.message : String(err));
      this.logger.error(
        `[storygraph.sync_run_sweep] [fail] durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${error}" - sweep failed`,
      );
      return 0;
    }
  }

  private notify(ownerId: number, state: boolean): void {
    this.changes.notify({ type: STORYGRAPH_SYNC_JOB_TYPE, ownerId, state });
  }
}
