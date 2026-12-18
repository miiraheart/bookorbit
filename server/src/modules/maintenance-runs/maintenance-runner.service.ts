import { randomUUID } from 'crypto';
import { hostname } from 'os';

import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { MaintenanceRun } from '../../db/schema';
import { JobChangesService } from '../jobs/job-changes.service';
import { MaintenanceRunsRepository, type MaintenanceWrite } from './maintenance-runs.repository';
import { MaintenanceTaskRegistry, type MaintenanceProgress, type MaintenanceTask } from './maintenance-task.registry';

export const MAINTENANCE_JOB_TYPE = 'maintenance' as const;
const TICK_MS = 15_000;
const HEARTBEAT_MS = 30_000;
/** Three missed heartbeats: the worker died or hung. */
export const MAINTENANCE_STALE_MS = 3 * HEARTBEAT_MS;
/** After this many failed attempts a task waits for a person to retry it instead of starting at every boot. */
export const MAINTENANCE_AUTO_ATTEMPTS = 3;
const SHUTDOWN_WAIT_MS = 10_000;
const EVENT = 'maintenance.run';

class RunTakenAway extends Error {
  constructor() {
    super('The run was cancelled or swept');
    this.name = 'RunTakenAway';
  }
}

function errorParts(error: unknown): { errorClass: string; message: string } {
  return {
    errorClass: error instanceof Error ? error.name : 'Error',
    message: sanitizeLogValue(error instanceof Error ? error.message : String(error)),
  };
}

/**
 * Drives the one-off maintenance tasks, one attempt at a time across every server: at boot each task
 * with no completed run is queued (or recorded as done when it finished before this runner existed),
 * a tick claims the next due attempt, and a sweep fails running attempts whose heartbeat went silent.
 */
@Injectable()
export class MaintenanceRunnerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MaintenanceRunnerService.name);
  private readonly workerId = `${hostname().slice(0, 30)}:${process.pid}:${randomUUID().slice(0, 8)}`;
  private current: { run: MaintenanceRun; abort: AbortController; done: Promise<void>; last: () => MaintenanceWrite } | null = null;
  private claiming = false;
  private stopped = false;

  constructor(
    private readonly registry: MaintenanceTaskRegistry,
    private readonly runs: MaintenanceRunsRepository,
    private readonly changes: JobChangesService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.sweep();
    for (const task of this.registry.all()) await this.queueTask(task);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    const current = this.current;
    if (!current) return;
    current.abort.abort();
    const ended = await Promise.race([
      current.done.then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), SHUTDOWN_WAIT_MS).unref()),
    ]);
    // A batch still in flight when the process exits: the attempt ends cancelled, not swept as failed later.
    if (!ended) await this.finish(current.run, 'cancelled', 'shutdown', current.last());
  }

  @Interval(TICK_MS)
  async tick(): Promise<void> {
    if (this.stopped || this.current || this.claiming) return;
    this.claiming = true;
    try {
      const run = await this.runs.claimNext(this.workerId, new Date()).finally(() => {
        this.claiming = false;
      });
      if (!run) return;
      this.notify(true);
      if (this.stopped) {
        await this.finish(run, 'cancelled', 'shutdown');
        return;
      }
      const abort = new AbortController();
      let last: MaintenanceWrite = { done: run.done, total: run.total, checkpoint: run.checkpoint };
      const done = this.drive(run, abort, (write) => (last = write)).finally(() => {
        this.current = null;
      });
      this.current = { run, abort, done, last: () => last };
      await done;
    } catch (error) {
      const { errorClass, message } = errorParts(error);
      this.logger.error(`[${EVENT}] [fail] worker=${this.workerId} errorClass=${errorClass} error="${message}" - maintenance tick failed`);
    }
  }

  @Interval(HEARTBEAT_MS)
  async sweep(now = Date.now()): Promise<number> {
    try {
      const failed = await this.runs.failStale(new Date(now - MAINTENANCE_STALE_MS));
      if (failed.length > 0) {
        this.notify(true);
        this.logger.warn(
          `[${EVENT}] [end] runIds=${failed.map((run) => run.id).join(',')} swept=${failed.length} - attempts that stopped reporting marked failed`,
        );
      }
      // A swept attempt starts again from its checkpoint, within the automatic attempts.
      for (const run of failed) {
        const task = this.registry.get(run.taskKey);
        if (task && task.signature === run.signature) await this.queueTask(task);
      }
      return failed.length;
    } catch (error) {
      const { errorClass, message } = errorParts(error);
      this.logger.error(`[${EVENT}] [fail] errorClass=${errorClass} error="${message}" - maintenance sweep failed`);
      return 0;
    }
  }

  /** A new attempt of a failed run's task, continuing where it stopped; null when one already waits or the work is done. */
  async retry(run: MaintenanceRun): Promise<MaintenanceRun | null> {
    if ((await this.runs.taskState(run.taskKey, run.signature)).completed) return null;
    const queued = await this.runs.queue({
      taskKey: run.taskKey,
      signature: run.signature,
      notBefore: new Date(),
      attempt: run.attempt + 1,
      checkpoint: run.checkpoint,
    });
    if (queued) {
      await this.runs.dismiss(run.id);
      this.notify(true);
    }
    return queued;
  }

  async cancel(run: MaintenanceRun): Promise<MaintenanceRun | null> {
    const cancelled = await this.runs.cancel(run.id);
    if (cancelled) {
      if (this.current?.run.id === run.id) this.current.abort.abort();
      this.notify(true);
    }
    return cancelled;
  }

  async dismiss(run: MaintenanceRun): Promise<MaintenanceRun | null> {
    const dismissed = await this.runs.dismiss(run.id);
    if (dismissed) this.notify(true);
    return dismissed;
  }

  async findByIds(ids: readonly number[]): Promise<MaintenanceRun[]> {
    return await this.runs.findByIds(ids);
  }

  private async queueTask(task: MaintenanceTask): Promise<void> {
    try {
      const state = await this.runs.taskState(task.key, task.signature);
      if (state.completed || state.active) return;
      if (task.legacyDone && (await task.legacyDone())) {
        await this.runs.adopt(task.key, task.signature);
        this.logger.log(`[${EVENT}] [end] taskKey=${task.key} signature=${task.signature} adopted=true - completed before the runner existed`);
        return;
      }
      if (state.failures >= MAINTENANCE_AUTO_ATTEMPTS) return;
      const last = await this.runs.lastStopped(task.key, task.signature);
      const queued = await this.runs.queue({
        taskKey: task.key,
        signature: task.signature,
        notBefore: new Date(Date.now() + task.startDelayMs),
        attempt: (last?.attempt ?? 0) + 1,
        checkpoint: last?.checkpoint ?? null,
      });
      if (queued) this.notify(true);
    } catch (error) {
      const { errorClass, message } = errorParts(error);
      this.logger.error(`[${EVENT}] [fail] taskKey=${task.key} errorClass=${errorClass} error="${message}" - maintenance task not queued`);
    }
  }

  private async drive(run: MaintenanceRun, abort: AbortController, remember: (write: MaintenanceWrite) => void): Promise<void> {
    const startedAt = Date.now();
    const ids = `runId=${run.id} taskKey=${run.taskKey} signature=${run.signature} attempt=${run.attempt}`;
    const task = this.registry.get(run.taskKey);
    if (!task || task.signature !== run.signature) {
      // An attempt left by another version of the server: this one does not know how to run it.
      await this.finish(run, 'cancelled', 'unknown-task');
      return;
    }
    this.logger.log(`[${EVENT}] [start] ${ids} resumed=${run.checkpoint !== null} - maintenance task started`);
    let last: MaintenanceWrite = { done: run.done, total: run.total, checkpoint: run.checkpoint };
    const report = async (progress: MaintenanceProgress): Promise<void> => {
      last = { ...last, ...progress };
      remember(last);
      if (!(await this.runs.report(run.id, this.workerId, last))) {
        abort.abort();
        throw new RunTakenAway();
      }
      this.notify(false);
    };
    const heartbeat = setInterval(() => {
      this.runs
        .report(run.id, this.workerId, last)
        .then((owned) => {
          if (!owned) abort.abort();
        })
        .catch((error: unknown) => {
          const { errorClass, message } = errorParts(error);
          this.logger.warn(`[${EVENT}] [fail] ${ids} errorClass=${errorClass} error="${message}" - heartbeat not written`);
        });
    }, HEARTBEAT_MS);
    heartbeat.unref();
    try {
      const outcome = await task.run({ checkpoint: run.checkpoint, signal: abort.signal, report });
      const write: MaintenanceWrite = { ...outcome };
      if (abort.signal.aborted) {
        await this.finish(run, 'cancelled', this.stopped ? 'shutdown' : null, write);
      } else if (outcome.failed > 0) {
        await this.finish(run, 'failed', 'items-failed', write);
      } else if (await this.finish(run, 'completed', null, write)) {
        await this.afterCompleted(task, ids);
      }
      this.logger.log(
        `[${EVENT}] [end] ${ids} durationMs=${Date.now() - startedAt} done=${outcome.done} failed=${outcome.failed} cancelled=${abort.signal.aborted} - maintenance task ended`,
      );
    } catch (error) {
      const { errorClass, message } = errorParts(error);
      if (!(error instanceof RunTakenAway)) {
        if (abort.signal.aborted) await this.finish(run, 'cancelled', this.stopped ? 'shutdown' : null, last);
        else await this.finish(run, 'failed', 'crashed', last);
      }
      this.logger.warn(
        `[${EVENT}] [fail] ${ids} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${message}" - maintenance task stopped`,
      );
    } finally {
      clearInterval(heartbeat);
    }
  }

  /** The run is completed whatever this does; a failure here is logged, never turned into a failed run. */
  private async afterCompleted(task: MaintenanceTask, ids: string): Promise<void> {
    try {
      await task.onCompleted?.();
    } catch (error) {
      const { errorClass, message } = errorParts(error);
      this.logger.warn(`[${EVENT}] [fail] ${ids} errorClass=${errorClass} error="${message}" - completion not recorded for older servers`);
    }
  }

  private async finish(
    run: MaintenanceRun,
    status: 'completed' | 'failed' | 'cancelled',
    errorCode: string | null,
    write?: MaintenanceWrite,
  ): Promise<boolean> {
    const ended = await this.runs.finish(run.id, this.workerId, status, errorCode, write);
    if (ended) this.notify(true);
    return ended !== null;
  }

  private notify(state: boolean): void {
    this.changes.notify({ type: MAINTENANCE_JOB_TYPE, ownerId: null, state });
  }
}
