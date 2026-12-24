import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Permission, type JobActionKind, type JobCounts, type JobStatus, type JobSubject } from '@bookorbit/types';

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
import type { ReadAlongIndexRunRow } from '../../db/schema';
import { ReadAlongIndexRunsRepository, type ReadAlongIndexRunPageRow } from './read-along-index-runs.repository';
import { ReadAlongIndexService } from './read-along-index.service';

export const READ_ALONG_INDEX_FAILED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const NO_COUNTS: JobCounts = { queue: 0, needsYou: 0, failed: 0, running: 0, queued: 0, paused: 0 };
const RUN_ID = /^[1-9][0-9]{0,9}$/;

export interface ReadAlongIndexJobRow extends SourceRow {
  run: ReadAlongIndexRunPageRow;
}

/** The index belongs to no account; whoever manages the server sees it. */
export function managesReadAlongIndex(user: RequestUser): boolean {
  return user.active && (user.isSuperuser || user.permissions.includes(Permission.ManageAppSettings));
}

function statusOf(row: Pick<ReadAlongIndexRunRow, 'status'>): JobStatus {
  switch (row.status) {
    case 'queued':
    case 'running':
    case 'completed':
    case 'cancelled':
      return row.status;
    default:
      return 'failed';
  }
}

function coversOwnerless(owner: JobOwnerFilter): boolean {
  return owner === null || owner.ownerless;
}

/** Runs of the read-along index in the Jobs area: retry a failed run, cancel a queued one, dismiss a failure. */
@Injectable()
export class ReadAlongIndexJobSource implements JobSource<ReadAlongIndexJobRow>, OnModuleInit {
  readonly type = 'read-along-index' as const;
  readonly failedWindowMs = READ_ALONG_INDEX_FAILED_WINDOW_MS;

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly runs: ReadAlongIndexRunsRepository,
    private readonly index: ReadAlongIndexService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  access(user: RequestUser): JobAccess {
    return { own: false, all: managesReadAlongIndex(user) };
  }

  async list(query: SourceListQuery, viewer: JobViewer): Promise<ReadAlongIndexJobRow[]> {
    if (!viewer.access.all || !coversOwnerless(query.owner)) return [];
    const rows = await this.runs.pageForJobs({
      view: query.view,
      cutoffAt: query.cutoffAt,
      after: query.after,
      typeIndex: query.typeIndex,
      limit: query.limit,
    });
    return rows.map((run) => ({ nativeId: String(run.id), key: run.key, run, item: this.item(run) }));
  }

  async counts(query: SourceCountQuery, viewer: JobViewer): Promise<JobCounts> {
    if (!viewer.access.all || !coversOwnerless(query.owner)) return { ...NO_COUNTS };
    const { running, queued, failed, needsYou } = await this.runs.countForJobs(query.cutoffAt);
    return { ...NO_COUNTS, queue: running + queued, running, queued, failed, needsYou };
  }

  /** The index has no book or library to name; the row's type says what it is. */
  describe(): Promise<Map<string, JobSubject>> {
    return Promise.resolve(new Map());
  }

  actions(row: ReadAlongIndexJobRow): { actions: JobActionKind[]; note: string | null } {
    // A failed import is not dismissed: until it is retried and completes, the pairs can only be read.
    if (row.run.needsYou) return { actions: ['retry'], note: null };
    switch (row.run.status) {
      case 'queued':
        return { actions: ['cancel'], note: null };
      case 'failed':
        return { actions: row.run.dismissedAt === null ? ['retry', 'dismiss'] : ['retry'], note: null };
      default:
        return { actions: [], note: null };
    }
  }

  async act(action: JobActionKind, nativeIds: string[], viewer: JobViewer): Promise<SourceActionResult[]> {
    const ids = [...new Set(nativeIds.filter((id) => RUN_ID.test(id)).map(Number))];
    const found = new Map((viewer.access.all ? await this.runs.findByIds(ids) : []).map((run) => [String(run.id), run]));
    const results: SourceActionResult[] = [];
    for (const id of nativeIds) {
      const run = found.get(id);
      if (!run) {
        results.push({ id, outcome: 'not-found', status: null });
        continue;
      }
      results.push(await this.apply(action, run, viewer.user));
    }
    return results;
  }

  private async apply(action: JobActionKind, run: ReadAlongIndexRunRow, user: RequestUser): Promise<SourceActionResult> {
    const id = String(run.id);
    if (action === 'cancel' && run.status === 'queued') {
      const cancelled = await this.runs.cancelQueued(run.id);
      return cancelled
        ? { id, outcome: 'done', status: 'cancelled' }
        : { id, outcome: 'conflict', status: statusOf((await this.runs.find(run.id)) ?? run) };
    }
    if (action === 'dismiss' && run.status === 'failed' && !(await this.runs.needsYou(run.id))) {
      const dismissed = await this.runs.dismiss(run.id);
      return { id, outcome: dismissed ? 'done' : 'skipped', status: 'failed' };
    }
    if (action === 'retry' && run.status === 'failed') {
      await this.index.request('manual', user.id);
      return { id, outcome: 'done', status: 'failed' };
    }
    return { id, outcome: 'refused', status: statusOf(run) };
  }

  private item(run: ReadAlongIndexRunPageRow): SourceItem {
    const status = run.needsYou ? 'needs-you' : statusOf(run);
    return {
      kind: run.trigger,
      shape: 'job',
      status,
      reason: status === 'failed' || status === 'needs-you' ? (run.errorCode ?? 'error') : null,
      phase: status === 'running' ? 'import' : null,
      done: null,
      total: null,
      percent: null,
      position: null,
      requester: null,
      cost: null,
      createdAt: run.createdAt.toISOString(),
      startedAt: run.startedAt?.toISOString() ?? null,
      pausedAt: null,
      finishedAt: run.finishedAt?.toISOString() ?? null,
      extra: null,
    };
  }
}
