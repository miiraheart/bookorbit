import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { GoodreadsSyncRun, GoodreadsSyncRunTrigger } from '../../db/schema';
import { JobChangesService } from '../jobs/job-changes.service';
import { GoodreadsSyncRunsRepository, type GoodreadsSyncProgress } from './goodreads-sync-runs.repository';

export const GOODREADS_SYNC_JOB_TYPE = 'goodreads-sync' as const;
/** A pass beats every 15 s whatever Goodreads does; one silent this long, and not driven here, is dead. */
export const GOODREADS_RUN_STALE_MS = 3 * 60_000;
const SWEEP_EVERY_MS = 60_000;
/** Ended runs are kept 90 days, and the newest 20 of each account longer. */
const KEEP_ENDED_MS = 90 * 24 * 60 * 60 * 1000;
const KEEP_PER_USER = 20;

type RunRef = Pick<GoodreadsSyncRun, 'id' | 'userId'>;

/**
 * Where a Goodreads sync pass moves between states. A pass starts running (or resumes the account's
 * paused one), reports each source, and ends completed, failed or cancelled; the shared Goodreads
 * pause parks it as paused until the pause ends. Every move is a guarded row update, and the Jobs page
 * hears of each one.
 */
@Injectable()
export class GoodreadsSyncRunsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GoodreadsSyncRunsService.name);
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private liveRunIds: () => readonly number[] = () => [];

  constructor(
    private readonly runs: GoodreadsSyncRunsRepository,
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

  /** The runs a pass of this process is driving, which a long wait behind the shared pace must not get swept as dead. */
  trackLiveRuns(provider: () => readonly number[]): void {
    this.liveRunIds = provider;
  }

  async start(userId: number, trigger: GoodreadsSyncRunTrigger, sourcesTotal: number): Promise<{ run: GoodreadsSyncRun; joined: boolean }> {
    const started = await this.runs.start(userId, trigger, sourcesTotal);
    this.notify(userId, !started.joined);
    return started;
  }

  async progress(run: RunRef, progress: GoodreadsSyncProgress): Promise<void> {
    await this.runs.progress(run.id, progress);
    this.notify(run.userId, false);
  }

  async heartbeat(run: RunRef): Promise<void> {
    await this.runs.heartbeat(run.id);
  }

  async finish(
    run: RunRef,
    status: 'completed' | 'failed' | 'cancelled',
    errorCode: string | null,
    progress: GoodreadsSyncProgress,
  ): Promise<GoodreadsSyncRun | null> {
    const ended = await this.runs.finish(run.id, status, errorCode, progress);
    if (ended) this.notify(run.userId, true);
    return ended;
  }

  async pauseRun(run: RunRef, retryAt: Date, progress: GoodreadsSyncProgress): Promise<void> {
    if (await this.runs.pauseRun(run.id, retryAt, progress)) this.notify(run.userId, true);
  }

  async duePaused(now = new Date()): Promise<GoodreadsSyncRun[]> {
    return await this.runs.duePaused(now);
  }

  async cancelUnfinished(run: RunRef): Promise<GoodreadsSyncRun | null> {
    const cancelled = await this.runs.cancelUnfinished(run.id);
    if (cancelled) this.notify(run.userId, true);
    return cancelled;
  }

  async findByIds(ids: readonly number[]): Promise<GoodreadsSyncRun[]> {
    return await this.runs.findByIds(ids);
  }

  async latest(userId: number): Promise<GoodreadsSyncRun | null> {
    return await this.runs.latest(userId);
  }

  async dismiss(run: RunRef): Promise<GoodreadsSyncRun | null> {
    const dismissed = await this.runs.dismiss(run.id);
    if (dismissed) this.notify(run.userId, true);
    return dismissed;
  }

  async prune(now = Date.now()): Promise<number> {
    return await this.runs.prune(new Date(now - KEEP_ENDED_MS), KEEP_PER_USER);
  }

  async sweep(now = Date.now(), staleMs = GOODREADS_RUN_STALE_MS): Promise<number> {
    const startedAt = Date.now();
    try {
      const failed = await this.runs.failStale(new Date(now - staleMs), this.liveRunIds());
      for (const run of failed) this.notify(run.userId, true);
      if (failed.length > 0) {
        this.logger.warn(
          `[goodreads.sync_run_sweep] [end] durationMs=${Date.now() - startedAt} failedRuns=${failed.length} runIds=${failed.map((run) => run.id).join(',')} - runs that stopped reporting marked failed`,
        );
      }
      return failed.length;
    } catch (err) {
      const errorClass = err instanceof Error ? err.constructor.name : 'Error';
      const error = sanitizeLogValue(err instanceof Error ? err.message : String(err));
      this.logger.error(
        `[goodreads.sync_run_sweep] [fail] durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${error}" - sweep failed`,
      );
      return 0;
    }
  }

  private notify(ownerId: number, state: boolean): void {
    this.changes.notify({ type: GOODREADS_SYNC_JOB_TYPE, ownerId, state });
  }
}
