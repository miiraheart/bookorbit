import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';

import { runAsBackgroundWork } from '../../common/provider-pace/pace-lane';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { SeriesCatalogRunRow } from '../../db/schema';
import { JobChangesService } from '../jobs/job-changes.service';
import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { SeriesCatalogRunsRepository } from './series-catalog-runs.repository';
import { SeriesCatalogRepository } from './series-catalog.repository';
import { SeriesCatalogService } from './series-catalog.service';

export const SERIES_CATALOG_TICK_MS = 60_000;
/** Series one sweep reads at most, oldest first; the rest wait for the next. */
export const SERIES_CATALOG_SWEEP_LIMIT = 200;
/** The sweep's share of Hardcover's 5,000 calls a day, so metadata fetch and Author Works keep the rest. */
export const SERIES_CATALOG_DAILY_CALLS = 1_500;
/** A running run that has not reported for this long has lost its worker. */
export const SERIES_CATALOG_STALE_MS = 15 * 60_000;
const DEFAULT_PAUSE_MS = 60_000;

/**
 * Works the series catalogue job: every minute it ends runs whose worker died, adds one sweep when
 * series are due, and works queued runs one series at a time in the background lane of the shared
 * Hardcover pace. A request to slow down pauses the run; a crash ends it failed.
 */
@Injectable()
export class SeriesCatalogRunner implements OnModuleDestroy {
  private readonly logger = new Logger(SeriesCatalogRunner.name);
  private working = false;
  private stopped = false;
  now = (): Date => new Date();

  constructor(
    private readonly runs: SeriesCatalogRunsRepository,
    private readonly repo: SeriesCatalogRepository,
    private readonly catalog: SeriesCatalogService,
    private readonly changes: JobChangesService,
  ) {}

  onModuleDestroy(): void {
    this.stopped = true;
  }

  @Interval(SERIES_CATALOG_TICK_MS)
  async tick(): Promise<void> {
    if (this.working || this.stopped) return;
    this.working = true;
    try {
      const stale = await this.runs.failStale(new Date(this.now().getTime() - SERIES_CATALOG_STALE_MS));
      if (stale.length > 0) this.notify(true);
      await this.scheduleSweep();
      for (let run = await this.runs.claimNext(this.now()); run && !this.stopped; run = await this.runs.claimNext(this.now())) {
        this.notify(true);
        await this.work(run);
      }
    } catch (err) {
      this.logger.warn(
        `[series_catalog.tick] [fail] errorClass=${errorClass(err)} error="${sanitizeLogValue(message(err))}" - series catalogue tick failed`,
      );
    } finally {
      this.working = false;
    }
  }

  /** One sweep at a time, and none while nothing is due or Hardcover has no key: no empty rows on the Jobs page. */
  private async scheduleSweep(): Promise<void> {
    if (await this.runs.hasOpenRun('sweep')) return;
    if (!(await this.catalog.hardcoverKey())) return;
    if ((await this.repo.dueSeriesIds(this.now(), 1)).length === 0) return;
    await this.runs.enqueue('sweep', null, null);
    this.notify(true);
  }

  private async work(run: SeriesCatalogRunRow): Promise<void> {
    const event = 'series_catalog.run';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] runId=${run.id} scope=${run.scope} seriesId=${run.seriesId ?? 'none'} - series catalogue run started`);
    const counts = { done: run.done, total: run.total, failed: run.failedCount, needsYou: run.needsYouCount, calls: run.calls };
    try {
      const apiKey = await this.catalog.hardcoverKey();
      if (!apiKey) return await this.end(run, 'failed', 'provider_disabled', counts, startedAt);
      const seriesIds =
        run.scope === 'series' && run.seriesId !== null ? [run.seriesId] : await this.repo.dueSeriesIds(this.now(), SERIES_CATALOG_SWEEP_LIMIT);
      counts.total = counts.done + seriesIds.length;
      await this.runs.progress(run.id, counts);
      for (const seriesId of seriesIds) {
        if (this.stopped) return;
        if ((await this.runs.status(run.id)) !== 'running') return this.notify(true);
        if (run.scope === 'sweep' && (await this.sweepBudgetSpent())) {
          await this.runs.pause(run.id, nextUtcDay(this.now()), 'daily_budget');
          return this.notify(true);
        }
        const outcome = await runAsBackgroundWork(() => this.catalog.readSeries(seriesId, apiKey, this.now()));
        counts.done++;
        counts.calls += outcome.calls;
        if (outcome.state === 'failed') counts.failed++;
        if (outcome.state === 'ambiguous') counts.needsYou++;
        await this.runs.progress(run.id, counts);
        // A refused key refuses every series: the sweep waits a day instead of failing them one by one.
        if (run.scope === 'sweep' && outcome.errorCode === 'provider_disabled') {
          await this.runs.pause(run.id, nextUtcDay(this.now()), 'provider_disabled');
          return this.notify(true);
        }
        this.notify(false);
      }
      await this.end(run, 'completed', null, counts, startedAt);
    } catch (err) {
      if (err instanceof ProviderThrottleError) {
        const waitMs = err.retryAfterSeconds !== undefined ? err.retryAfterSeconds * 1000 : DEFAULT_PAUSE_MS;
        await this.runs.progress(run.id, counts);
        await this.runs.pause(run.id, new Date(this.now().getTime() + waitMs), 'provider_throttled');
        this.logger.warn(
          `[${event}] [fail] runId=${run.id} durationMs=${Date.now() - startedAt} errorClass=ProviderThrottleError error="paused" - series catalogue run paused`,
        );
        return this.notify(true);
      }
      this.logger.warn(
        `[${event}] [fail] runId=${run.id} durationMs=${Date.now() - startedAt} errorClass=${errorClass(err)} error="${sanitizeLogValue(message(err))}" - series catalogue run failed`,
      );
      await this.end(run, 'failed', 'unexpected', counts, startedAt);
    }
  }

  private async sweepBudgetSpent(): Promise<boolean> {
    return (await this.runs.sweepCallsSince(utcDayStart(this.now()))) >= SERIES_CATALOG_DAILY_CALLS;
  }

  private async end(
    run: SeriesCatalogRunRow,
    status: 'completed' | 'failed',
    errorCode: string | null,
    counts: { done: number; total: number; failed: number; needsYou: number; calls: number },
    startedAt: number,
  ): Promise<void> {
    await this.runs.progress(run.id, counts);
    if (await this.runs.finish(run.id, status, errorCode)) {
      this.logger.log(
        `[series_catalog.run] [end] runId=${run.id} durationMs=${Date.now() - startedAt} status=${status} series=${counts.done} failed=${counts.failed} needsYou=${counts.needsYou} calls=${counts.calls} - series catalogue run ended`,
      );
    }
    this.notify(true);
  }

  private notify(state: boolean): void {
    this.changes.notify({ type: 'series-catalog', ownerId: null, state });
  }
}

function utcDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function nextUtcDay(now: Date): Date {
  return new Date(utcDayStart(now).getTime() + 86_400_000);
}

function errorClass(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
