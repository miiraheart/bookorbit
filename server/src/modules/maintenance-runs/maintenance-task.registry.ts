import { Injectable } from '@nestjs/common';

export interface MaintenanceProgress {
  done: number;
  total?: number | null;
  failed?: number;
  extra?: Record<string, number>;
  checkpoint?: Record<string, unknown> | null;
}

export interface MaintenanceContext {
  /** Where the last attempt stopped; null on a first run. */
  checkpoint: Record<string, unknown> | null;
  /** Aborted on cancel, on shutdown and when a sweep took the run away; checked between batches. */
  signal: AbortSignal;
  /** Records progress and the heartbeat; throws when the run is no longer this worker's. */
  report: (progress: MaintenanceProgress) => Promise<void>;
}

/** What a task returns: `failed` above zero ends the run failed with `items-failed`, its checkpoint kept for a retry. */
export interface MaintenanceOutcome {
  done: number;
  total?: number | null;
  failed: number;
  extra?: Record<string, number>;
  checkpoint?: Record<string, unknown> | null;
}

export interface MaintenanceTask {
  /** Stable id, also the wording key `jobsArea.types.maintenance.titles.<key>`. */
  key: string;
  /** What the work is for; a completed run of this signature never runs again. */
  signature: string;
  /** Waits this long after boot, so the first scans and requests do not compete with it. */
  startDelayMs: number;
  /** A completion recorded before the task ran through this runner (an old settings key, say). */
  legacyDone?: () => Promise<boolean>;
  /** Told after a completed run, to keep the old record written for an older version of the server. */
  onCompleted?: () => Promise<void>;
  run(context: MaintenanceContext): Promise<MaintenanceOutcome>;
}

/** The one-off tasks the maintenance runner drives; modules register theirs in onModuleInit. */
@Injectable()
export class MaintenanceTaskRegistry {
  private readonly tasks = new Map<string, MaintenanceTask>();

  register(task: MaintenanceTask): void {
    if (this.tasks.has(task.key)) throw new Error(`Maintenance task ${task.key} is registered twice`);
    this.tasks.set(task.key, task);
  }

  get(key: string): MaintenanceTask | null {
    return this.tasks.get(key) ?? null;
  }

  all(): MaintenanceTask[] {
    return [...this.tasks.values()];
  }
}
