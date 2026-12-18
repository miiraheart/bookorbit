import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Permission, type JobActionKind, type JobCounts, type JobStatus, type JobSubject, type WorkHoldStatus } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type {
  JobAccess,
  JobOwnerFilter,
  JobSource,
  JobViewer,
  SourceActionResult,
  SourceCountQuery,
  SourceItem,
  SourceListQuery,
  SourceRow,
} from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { WorkHoldRepository, type WorkHoldPageRow } from './work-hold.repository';
import { WorkHoldService } from './work-hold.service';

export const WORK_HOLD_FAILED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const HOLD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_COUNTS: JobCounts = { queue: 0, needsYou: 0, failed: 0, running: 0, queued: 0, paused: 0 };

const STATUS: Record<WorkHoldStatus, JobStatus> = {
  active: 'paused',
  released: 'completed',
  expired: 'failed',
  cancelled: 'cancelled',
};

const REASON: Record<WorkHoldStatus, string | null> = {
  active: 'held',
  released: null,
  expired: 'expired',
  cancelled: 'lifted',
};

export interface WorkHoldJobRow extends SourceRow {
  hold: WorkHoldPageRow;
}

function statusOf(status: string): JobStatus {
  return STATUS[status as WorkHoldStatus] ?? 'failed';
}

/** A read of one account's own rows that leaves out the ownerless ones holds no holds. */
function coversOwnerless(owner: JobOwnerFilter): boolean {
  return owner === null || owner.ownerless;
}

/**
 * Deploy holds in the Jobs area. They belong to no account and show to those who manage the server.
 * An active hold is paused work; its one action, Resume, lifts it early.
 */
@Injectable()
export class WorkHoldJobSource implements JobSource<WorkHoldJobRow>, OnModuleInit {
  readonly type = 'work-hold' as const;
  readonly failedWindowMs = WORK_HOLD_FAILED_WINDOW_MS;

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly holds: WorkHoldRepository,
    private readonly service: WorkHoldService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  access(user: RequestUser): JobAccess {
    return { own: false, all: user.active && (user.isSuperuser || user.permissions.includes(Permission.ManageAppSettings)) };
  }

  async list(query: SourceListQuery, viewer: JobViewer): Promise<WorkHoldJobRow[]> {
    if (!viewer.access.all || !coversOwnerless(query.owner)) return [];
    const rows = await this.holds.pageForJobs({
      view: query.view,
      cutoffAt: query.cutoffAt,
      after: query.after,
      typeIndex: query.typeIndex,
      limit: query.limit,
    });
    return rows.map((hold) => ({ nativeId: hold.id, key: hold.key, hold, item: this.item(hold) }));
  }

  async counts(query: SourceCountQuery, viewer: JobViewer): Promise<JobCounts> {
    if (!viewer.access.all || !coversOwnerless(query.owner)) return { ...NO_COUNTS };
    const { active, failed } = await this.holds.countForJobs(query.cutoffAt);
    return { ...NO_COUNTS, queue: active, paused: active, failed };
  }

  describe(): Promise<Map<string, JobSubject>> {
    return Promise.resolve(new Map());
  }

  actions(row: WorkHoldJobRow, viewer: JobViewer): { actions: JobActionKind[]; note: string | null } {
    return { actions: row.hold.status === 'active' && viewer.access.all ? ['resume'] : [], note: null };
  }

  async act(action: JobActionKind, nativeIds: string[], viewer: JobViewer): Promise<SourceActionResult[]> {
    const ids = viewer.access.all ? [...new Set(nativeIds.filter((id) => HOLD_ID.test(id)))] : [];
    const rows = new Map((await (ids.length > 0 ? this.holds.findStatuses(ids) : Promise.resolve([]))).map((row) => [row.id, row]));
    const results: SourceActionResult[] = [];
    for (const id of nativeIds) {
      const row = rows.get(id);
      if (!row) results.push({ id, outcome: 'not-found', status: null });
      else if (action !== 'resume') results.push({ id, outcome: 'refused', status: statusOf(row.status) });
      else if (row.status !== 'active') results.push({ id, outcome: 'skipped', status: statusOf(row.status) });
      else if (await this.service.lift(id, viewer.user.id)) results.push({ id, outcome: 'done', status: 'cancelled' });
      else results.push({ id, outcome: 'skipped', status: null });
    }
    return results;
  }

  private item(hold: WorkHoldPageRow): SourceItem {
    const status = statusOf(hold.status);
    return {
      kind: null,
      shape: 'job',
      status,
      reason: REASON[hold.status as WorkHoldStatus] ?? null,
      phase: null,
      done: null,
      total: null,
      percent: null,
      position: null,
      requester: null,
      cost: null,
      createdAt: hold.createdAt.toISOString(),
      startedAt: null,
      pausedAt: status === 'paused' ? hold.createdAt.toISOString() : null,
      finishedAt: hold.endedAt ? hold.endedAt.toISOString() : null,
      extra: null,
    };
  }
}
