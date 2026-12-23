import { BadRequestException, ConflictException, HttpException, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { IndexerPluginRunError } from '@bookorbit/types';

import { sanitizeLogValue } from '../../../../common/utils/log-sanitize.utils';
import type { RequestIndexerPluginRun } from '../../../../db/schema';
import { JobChangesService } from '../../../jobs/job-changes.service';
import { PluginBackupStore } from './plugin-backup.store';
import { PluginRunFailure } from './plugin-replace.service';
import { PluginRunsRepository, type NewPluginRun, type PluginRunEnding } from './plugin-runs.repository';

export const INDEXER_PLUGIN_JOB_TYPE = 'indexer-plugin' as const;
/** Inspecting, fetching and loading are each bounded well under this, so a run still running after it is dead. */
export const PLUGIN_RUN_STALE_MS = 5 * 60_000;
const SWEEP_EVERY_MS = 5 * 60_000;

export interface PluginRunWork<T> {
  result: T;
  ending?: PluginRunEnding;
  /** A run that found nothing left to do, such as an automatic update switched off while it waited. */
  cancelled?: boolean;
}

/**
 * Where an install, update or restore of a plugin moves between states, one at a time for the
 * whole server. A run is a row from the moment it is asked for: it waits as queued behind the run
 * in progress, then runs, then ends completed, failed or cancelled, and the Jobs page hears each move.
 *
 * The work happens in the process that took the request, because that is the process whose
 * registry the new plugin has to land in. Each step is bounded, so a run ends within minutes; one a
 * crash cut off is failed at the next boot, and the sweep catches a running row nothing drives.
 */
@Injectable()
export class PluginRunsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PluginRunsService.name);
  private tail: Promise<void> = Promise.resolve();
  private readonly live = new Set<number>();
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly runs: PluginRunsRepository,
    private readonly backups: PluginBackupStore,
    private readonly changes: JobChangesService,
  ) {}

  async onModuleInit(): Promise<void> {
    for (const run of await this.runs.interruptAll()) this.notify(run);
    await this.backups.recover();
    this.sweepTimer = setInterval(() => void this.sweep(), SWEEP_EVERY_MS);
    this.sweepTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }

  /** Runs one change to the plugin files, recorded as a run, after every change asked for before it. */
  async execute<T>(
    request: NewPluginRun,
    work: (run: RequestIndexerPluginRun) => Promise<PluginRunWork<T>>,
  ): Promise<{ run: RequestIndexerPluginRun; result: T }> {
    const queued = await this.runs.enqueue(request);
    this.notify(queued);
    return await this.exclusive(async () => {
      const run = await this.runs.start(queued.id);
      if (!run) throw new ConflictException('That plugin change was cancelled before it started');
      return await this.drive(run, work);
    });
  }

  /** Records a run that could not even start, such as an automatic update whose check failed. */
  async recordFailure(request: NewPluginRun, code: IndexerPluginRunError): Promise<void> {
    const queued = await this.runs.enqueue(request);
    const ended = await this.runs.finish(queued.id, 'failed', { errorCode: code });
    this.notify(ended ?? queued);
    this.logger.warn(
      `[request_indexer.plugin_run] [fail] runId=${queued.id} kind=${request.kind} type=${request.pluginType} durationMs=0 errorClass=PluginRunFailure error="${code}" - plugin run failed before it started`,
    );
  }

  /** For work that changes the plugin files without being a run, such as an uninstall: it waits for the run in progress. */
  async exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const current = this.tail.catch(() => undefined).then(operation);
    this.tail = current.then(
      () => undefined,
      () => undefined,
    );
    return await current;
  }

  async findByIds(ids: readonly number[]): Promise<RequestIndexerPluginRun[]> {
    return await this.runs.findByIds(ids);
  }

  async cancel(run: RequestIndexerPluginRun): Promise<RequestIndexerPluginRun | null> {
    const cancelled = await this.runs.cancelQueued(run.id);
    if (cancelled) this.notify(cancelled);
    return cancelled;
  }

  async dismiss(run: RequestIndexerPluginRun): Promise<RequestIndexerPluginRun | null> {
    const dismissed = await this.runs.dismiss(run.id);
    if (dismissed) this.notify(dismissed);
    return dismissed;
  }

  async sweep(now = Date.now()): Promise<number> {
    const failed = await this.runs.failStale(new Date(now - PLUGIN_RUN_STALE_MS), [...this.live]);
    for (const run of failed) this.notify(run);
    if (failed.length > 0) {
      this.logger.warn(
        `[request_indexer.plugin_run_sweep] [end] failedRuns=${failed.length} runIds=${failed.map((run) => run.id).join(',')} - runs nothing drives marked failed`,
      );
    }
    return failed.length;
  }

  private async drive<T>(run: RequestIndexerPluginRun, work: (run: RequestIndexerPluginRun) => Promise<PluginRunWork<T>>) {
    const started = Date.now();
    this.live.add(run.id);
    this.notify(run);
    this.logger.log(
      `[request_indexer.plugin_run] [start] runId=${run.id} kind=${run.kind} type=${run.pluginType} directory="${sanitizeLogValue(run.directory)}" - plugin run started`,
    );
    try {
      const outcome = await work(run);
      const ended = await this.runs.finish(run.id, outcome.cancelled ? 'cancelled' : 'completed', outcome.ending);
      this.notify(ended ?? run);
      this.logger.log(
        `[request_indexer.plugin_run] [end] runId=${run.id} kind=${run.kind} type=${run.pluginType} durationMs=${Date.now() - started} ` +
          `status=${ended?.status ?? 'unknown'} fromVersion=${ended?.fromVersion ?? 'none'} toVersion=${ended?.toVersion ?? 'none'} - plugin run ended`,
      );
      return { run: ended ?? run, result: outcome.result };
    } catch (error) {
      const code = codeOf(error);
      const ended = await this.runs.finish(run.id, 'failed', { errorCode: code });
      this.notify(ended ?? run);
      this.logger.warn(
        `[request_indexer.plugin_run] [fail] runId=${run.id} kind=${run.kind} type=${run.pluginType} durationMs=${Date.now() - started} ` +
          `errorClass=${error instanceof Error ? error.name : 'Error'} code=${code} error="${sanitizeLogValue(messageOf(error).slice(0, 200))}" - plugin run failed`,
      );
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(messageOf(error));
    } finally {
      this.live.delete(run.id);
    }
  }

  private notify(run: Pick<RequestIndexerPluginRun, 'requestedByUserId'>): void {
    this.changes.notify({ type: INDEXER_PLUGIN_JOB_TYPE, ownerId: run.requestedByUserId, state: true });
  }
}

function codeOf(error: unknown): IndexerPluginRunError {
  if (error instanceof PluginRunFailure) return error.code;
  return 'failed';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
