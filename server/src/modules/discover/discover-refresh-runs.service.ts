import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { DiscoverRefreshStatus } from '@bookorbit/types';

import type { DiscoverRefreshRun, DiscoverRefreshRunKind } from '../../db/schema';
import { JobChangesService } from '../jobs/job-changes.service';
import { DiscoverRefreshRunsRepository, type DiscoverRunCounts } from './discover-refresh-runs.repository';

export const DISCOVER_REFRESH_JOB_TYPE = 'discover-refresh' as const;
/** A pass writes a heartbeat as it reads; a running row no live pass owns and silent this long is dead. */
export const DISCOVER_RUN_STALE_MS = 15 * 60_000;
const SWEEP_EVERY_MS = 5 * 60_000;
/** Progress is written at most this often; the heartbeat it carries stays far inside the stale cutoff. */
const PROGRESS_WRITE_MS = 2_000;

type RunRef = Pick<DiscoverRefreshRun, 'id' | 'requestedBy'>;
export type DiscoverRunFailure = { code: string; error: string } | null;

/** One pass's run row as the pass sees it: report as it reads, end once. */
export interface DiscoverPassRecord {
  readonly id: number;
  /** Writes at most every couple of seconds; `now` writes at once, for a change the page shows (a new source). */
  report(counts: DiscoverRunCounts, now?: boolean): Promise<void>;
  end(status: 'completed' | 'failed', counts: DiscoverRunCounts, failure: DiscoverRunFailure): Promise<void>;
}

/**
 * Where a Discover refresh moves between states: it starts running, reports as it reads, and ends completed or
 * failed, with a code when a site stopped it or it crashed. Every move is a guarded row update, and the Jobs page
 * hears of each one.
 */
@Injectable()
export class DiscoverRefreshRunsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DiscoverRefreshRunsService.name);
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private readonly live = new Set<number>();

  constructor(
    private readonly runs: DiscoverRefreshRunsRepository,
    private readonly changes: JobChangesService,
  ) {}

  /** No pass survives a restart, so at boot every running row is dead; later sweeps spare the live pass. */
  async onModuleInit(): Promise<void> {
    await this.sweep(Date.now(), 0);
    this.sweepTimer = setInterval(() => void this.sweep(), SWEEP_EVERY_MS);
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }

  /** Opens a run for a pass starting now; the sweep spares it until the pass ends it. */
  async begin(kind: DiscoverRefreshRunKind, requestedBy: number | null): Promise<DiscoverPassRecord> {
    const run = await this.start(kind, requestedBy);
    this.live.add(run.id);
    let lastWriteAt = Date.now();
    return {
      id: run.id,
      report: async (counts, now = false) => {
        if (!now && Date.now() - lastWriteAt < PROGRESS_WRITE_MS) return;
        lastWriteAt = Date.now();
        await this.progress(run, counts);
      },
      end: async (status, counts, failure) => {
        try {
          await this.finish(run, status, counts, failure);
        } finally {
          this.live.delete(run.id);
        }
      },
    };
  }

  async start(kind: DiscoverRefreshRunKind, requestedBy: number | null): Promise<DiscoverRefreshRun> {
    const run = await this.runs.start(kind, requestedBy);
    this.notify(run, true);
    return run;
  }

  async progress(run: RunRef, counts: DiscoverRunCounts): Promise<void> {
    await this.runs.progress(run.id, counts);
    this.notify(run, false);
  }

  async finish(run: RunRef, status: 'completed' | 'failed', counts: DiscoverRunCounts, failure: DiscoverRunFailure = null): Promise<void> {
    if (await this.runs.finish(run.id, status, counts, failure)) this.notify(run, true);
  }

  /** The newest pass as its row says, the one read path of the page, Settings and the admin status. */
  async latestStatus(): Promise<DiscoverRefreshStatus | null> {
    const run = await this.runs.latest();
    if (!run) return null;
    const ended = run.status !== 'running';
    return {
      runId: run.id,
      kind: run.kind,
      running: !ended,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
      feedsOk: run.feedsOk,
      feedsFailed: run.feedsFailed,
      feedsPlanned: Math.max(run.feedsPlanned, run.feedsOk + run.feedsFailed),
      currentSource: ended ? null : run.currentSource,
      doneSources: run.doneSources,
      errorCode: run.errorCode,
      requests: run.requests,
      stopReason: run.error,
    };
  }

  async findByIds(ids: readonly number[]): Promise<DiscoverRefreshRun[]> {
    return await this.runs.findByIds(ids);
  }

  async dismiss(run: RunRef): Promise<DiscoverRefreshRun | null> {
    const dismissed = await this.runs.dismiss(run.id);
    if (dismissed) this.notify(run, true);
    return dismissed;
  }

  async sweep(now = Date.now(), staleMs = DISCOVER_RUN_STALE_MS): Promise<number> {
    const startedAt = Date.now();
    try {
      const failed = await this.runs.failStale(new Date(now - staleMs), [...this.live]);
      for (const run of failed) this.notify(run, true);
      if (failed.length > 0) {
        this.logger.warn(
          `[discover.refresh_sweep] [end] durationMs=${Date.now() - startedAt} failedRuns=${failed.length} runIds=${failed.map((run) => run.id).join(',')} - refreshes that stopped reporting marked failed`,
        );
      }
      return failed.length;
    } catch (err) {
      const errorClass = err instanceof Error ? err.constructor.name : 'Error';
      const error = sanitizeLogValue(err instanceof Error ? err.message : String(err));
      this.logger.error(
        `[discover.refresh_sweep] [fail] durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${error}" - sweep failed`,
      );
      return 0;
    }
  }

  private notify(run: RunRef, state: boolean): void {
    this.changes.notify({ type: DISCOVER_REFRESH_JOB_TYPE, ownerId: run.requestedBy, state });
  }
}
