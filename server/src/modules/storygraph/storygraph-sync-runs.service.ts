import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { StorygraphSyncRun, StorygraphSyncRunTrigger } from '../../db/schema';
import { JobChangesService } from '../jobs/job-changes.service';
import { StorygraphSyncRunsRepository, type StorygraphSyncCounts } from './storygraph-sync-runs.repository';

export const STORYGRAPH_SYNC_JOB_TYPE = 'storygraph-sync' as const;
/** A running pass writes a heartbeat with every book; one silent this long has died with its process. */
export const STORYGRAPH_RUN_STALE_MS = 10 * 60_000;
const SWEEP_EVERY_MS = 5 * 60_000;

/**
 * Where a sync pass moves between states. A pass starts running (or resumes the account's paused run),
 * reports each book, and ends completed, failed or cancelled; StoryGraph's bot check parks it as paused
 * until the pause ends. Every move is a row update, and the Jobs page hears of each one.
 */
@Injectable()
export class StorygraphSyncRunsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StorygraphSyncRunsService.name);
  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly runs: StorygraphSyncRunsRepository,
    private readonly changes: JobChangesService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.sweep();
    this.sweepTimer = setInterval(() => void this.sweep(), SWEEP_EVERY_MS);
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }

  async start(userId: number, trigger: StorygraphSyncRunTrigger, totalBooks: number): Promise<{ run: StorygraphSyncRun; joined: boolean }> {
    const started = await this.runs.start(userId, trigger, totalBooks);
    if (!started.joined) this.notify(userId, true);
    return started;
  }

  async progress(run: Pick<StorygraphSyncRun, 'id' | 'userId'>, counts: StorygraphSyncCounts): Promise<void> {
    await this.runs.progress(run.id, counts);
    this.notify(run.userId, false);
  }

  async finish(
    run: Pick<StorygraphSyncRun, 'id' | 'userId'>,
    status: 'completed' | 'failed' | 'cancelled',
    errorCode: string | null = null,
  ): Promise<void> {
    if (await this.runs.finish(run.id, status, errorCode)) this.notify(run.userId, true);
  }

  async pause(userId: number, retryAt: Date, counts?: StorygraphSyncCounts): Promise<StorygraphSyncRun> {
    const run = await this.runs.pause(userId, retryAt, counts);
    this.notify(userId, true);
    return run;
  }

  async pausedUserIds(): Promise<number[]> {
    return await this.runs.pausedUserIds();
  }

  /** A paused run whose account can no longer sync (disconnected, permission taken away) ends instead of waiting forever. */
  async cancelPaused(userId: number, errorCode: string): Promise<void> {
    if (await this.runs.cancelPaused(userId, errorCode)) this.notify(userId, true);
  }

  async findByIds(ids: readonly number[]): Promise<StorygraphSyncRun[]> {
    return await this.runs.findByIds(ids);
  }

  async dismiss(run: Pick<StorygraphSyncRun, 'id' | 'userId'>): Promise<StorygraphSyncRun | null> {
    const dismissed = await this.runs.dismiss(run.id);
    if (dismissed) this.notify(run.userId, true);
    return dismissed;
  }

  async sweep(now = Date.now()): Promise<number> {
    try {
      const failed = await this.runs.failStale(new Date(now - STORYGRAPH_RUN_STALE_MS));
      for (const run of failed) {
        this.logger.warn(
          `[storygraph.sync_run_sweep] [end] userId=${run.userId} runId=${run.id} status=failed errorCode=interrupted - run stopped reporting`,
        );
        this.notify(run.userId, true);
      }
      return failed.length;
    } catch (err) {
      const errorClass = err instanceof Error ? err.constructor.name : 'Error';
      const error = sanitizeLogValue(err instanceof Error ? err.message : String(err));
      this.logger.error(`[storygraph.sync_run_sweep] [fail] durationMs=${Date.now() - now} errorClass=${errorClass} error="${error}" - sweep failed`);
      return 0;
    }
  }

  private notify(ownerId: number, state: boolean): void {
    this.changes.notify({ type: STORYGRAPH_SYNC_JOB_TYPE, ownerId, state });
  }
}
