import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Permission, type JobActionKind, type JobCounts, type JobStatus, type JobSubject } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { MaintenanceRun } from '../../db/schema';
import type {
  JobAccess,
  JobOwnerFilter,
  JobSource,
  JobViewer,
  SourceActionResult,
  SourceCountQuery,
  SourceListQuery,
  SourceRow,
} from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { MaintenanceRunsRepository, type MaintenanceRunPageRow } from './maintenance-runs.repository';
import { MaintenanceRunnerService } from './maintenance-runner.service';

/** A failed task stays in Failed for a week; it does not start again by itself once it failed three times. */
export const MAINTENANCE_FAILED_VISIBLE_MS = 7 * 24 * 60 * 60 * 1000;
const RUN_ID = /^[1-9][0-9]{0,9}$/;

export interface MaintenanceJobRow extends SourceRow {
  run: MaintenanceRunPageRow;
}

type RunState = Pick<MaintenanceRun, 'status' | 'dismissedAt'>;

function stateAllows(run: RunState, action: JobActionKind): boolean {
  switch (action) {
    case 'cancel':
      return run.status === 'queued' || run.status === 'running';
    case 'retry':
    case 'dismiss':
      return run.status === 'failed' && run.dismissedAt === null;
    default:
      return false;
  }
}

/** Maintenance runs belong to no account; only a viewer who sees ownerless work reads them. */
function seesOwnerless(owner: JobOwnerFilter): boolean {
  return owner === null || owner.ownerless;
}

/**
 * One-off maintenance in the Jobs area: the backfills that fill data once after an upgrade. Each
 * attempt is a row; the task's name is the row's kind. Only accounts that manage the server see them.
 */
@Injectable()
export class MaintenanceJobSource implements JobSource<MaintenanceJobRow>, OnModuleInit {
  readonly type = 'maintenance' as const;
  readonly failedWindowMs = MAINTENANCE_FAILED_VISIBLE_MS;
  private readonly logger = new Logger(MaintenanceJobSource.name);

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly repo: MaintenanceRunsRepository,
    private readonly runner: MaintenanceRunnerService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  access(user: RequestUser): JobAccess {
    return { own: false, all: user.active && (user.isSuperuser || user.permissions.includes(Permission.ManageAppSettings)) };
  }

  async list(query: SourceListQuery): Promise<MaintenanceJobRow[]> {
    if (!seesOwnerless(query.owner)) return [];
    const rows = await this.repo.pageForJobs({
      view: query.view,
      cutoffAt: query.cutoffAt,
      after: query.after,
      typeIndex: query.typeIndex,
      limit: query.limit,
    });
    return rows.map((run) => {
      const status: JobStatus = run.status;
      const ended = status === 'completed' || status === 'failed' || status === 'cancelled';
      const extra = { ...(run.extra ?? {}), ...(run.failedCount > 0 ? { failed: run.failedCount } : {}) };
      return {
        nativeId: String(run.id),
        key: run.key,
        run,
        item: {
          kind: run.taskKey,
          shape: 'job',
          status,
          reason: status === 'failed' || status === 'cancelled' ? run.errorCode : null,
          phase: null,
          done: run.done,
          total: run.total,
          percent: null,
          position: null,
          requester: null,
          cost: null,
          createdAt: run.createdAt.toISOString(),
          startedAt: run.startedAt?.toISOString() ?? null,
          pausedAt: null,
          finishedAt: ended ? (run.finishedAt?.toISOString() ?? null) : null,
          extra: Object.keys(extra).length > 0 ? extra : null,
        },
      };
    });
  }

  async counts(query: SourceCountQuery): Promise<JobCounts> {
    if (!seesOwnerless(query.owner)) return { queue: 0, needsYou: 0, failed: 0, running: 0, queued: 0, paused: 0 };
    const counts = await this.repo.countForJobs(query.cutoffAt);
    return { queue: counts.running + counts.queued, needsYou: 0, failed: counts.failed, running: counts.running, queued: counts.queued, paused: 0 };
  }

  /** The task's name comes from the row's kind; there is no page to open. */
  describe(rows: readonly SourceRow[]): Promise<Map<string, JobSubject>> {
    return Promise.resolve(new Map(rows.map((row) => [row.nativeId, { label: null, byline: null, image: null, url: null }])));
  }

  actions(row: MaintenanceJobRow, viewer: JobViewer): { actions: JobActionKind[]; note: string | null } {
    if (!viewer.access.all) return { actions: [], note: null };
    return { actions: (['cancel', 'retry', 'dismiss'] as const).filter((action) => stateAllows(row.run, action)), note: null };
  }

  async act(action: JobActionKind, nativeIds: string[], viewer: JobViewer): Promise<SourceActionResult[]> {
    const ids = [...new Set(nativeIds.filter((id) => RUN_ID.test(id)).map(Number))];
    const rows = new Map((await this.runner.findByIds(ids)).map((row) => [String(row.id), row]));
    const results = new Map<string, SourceActionResult>();
    for (const id of new Set(nativeIds)) results.set(id, await this.actOn(action, id, rows.get(id) ?? null, viewer));
    return nativeIds.map((id) => results.get(id)!);
  }

  private async actOn(action: JobActionKind, id: string, row: MaintenanceRun | null, viewer: JobViewer): Promise<SourceActionResult> {
    const startedAt = Date.now();
    if (!row || !viewer.access.all) return { id, outcome: 'not-found', status: null };
    if (!stateAllows(row, action)) return { id, outcome: 'skipped', status: row.status };
    try {
      switch (action) {
        case 'cancel': {
          const cancelled = await this.runner.cancel(row);
          return { id, outcome: cancelled ? 'done' : 'skipped', status: cancelled?.status ?? row.status };
        }
        case 'retry':
          // Refused when the task finished meanwhile or an attempt already waits: retrying would do nothing.
          return (await this.runner.retry(row)) ? { id, outcome: 'done', status: 'failed' } : { id, outcome: 'refused', status: 'failed' };
        case 'dismiss':
          await this.runner.dismiss(row);
          return { id, outcome: 'done', status: 'failed' };
        default:
          return { id, outcome: 'skipped', status: row.status };
      }
    } catch (error) {
      this.logger.warn(
        `[maintenance.jobs_action] [fail] runId=${id} action=${action} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - maintenance job action failed`,
      );
      return { id, outcome: 'error', status: row.status };
    }
  }
}
