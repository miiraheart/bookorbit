import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Permission, type JobActionKind, type JobCounts, type JobStatus, type JobSubject } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { StorygraphSyncRun } from '../../db/schema';
import type { JobAccess, JobSource, JobViewer, SourceActionResult, SourceCountQuery, SourceListQuery, SourceRow } from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { StorygraphSyncRunsRepository, type StorygraphRunPageRow } from './storygraph-sync-runs.repository';
import { StorygraphSyncRunsService } from './storygraph-sync-runs.service';
import { StorygraphSyncService } from './storygraph-sync.service';

/** A failed sync stays in Failed for a week; the books it did not send stay pending and the next sync sends them. */
export const STORYGRAPH_SYNC_FAILED_VISIBLE_MS = 7 * 24 * 60 * 60 * 1000;
const RUN_ID = /^[1-9][0-9]{0,9}$/;
const SETTINGS_URL = '/settings/storygraph';

type RunState = Pick<StorygraphSyncRun, 'userId' | 'status' | 'dismissedAt'>;

export interface StorygraphSyncJobRow extends SourceRow {
  run: StorygraphRunPageRow;
}

function statusOf(run: Pick<StorygraphSyncRun, 'status'>): JobStatus {
  return run.status;
}

function reasonOf(run: Pick<StorygraphSyncRun, 'status' | 'errorCode'>): string | null {
  if (run.status === 'paused') return 'bot-check';
  if (run.status === 'failed' || run.status === 'cancelled') return run.errorCode;
  return null;
}

function stateAllows(run: RunState, action: JobActionKind): boolean {
  switch (action) {
    case 'cancel':
      return run.status === 'running' || run.status === 'paused';
    case 'retry':
    case 'dismiss':
      return run.status === 'failed' && run.dismissedAt === null;
    default:
      return false;
  }
}

/** Only the account a sync belongs to can retry it: it runs with that account's StoryGraph session. */
function viewerMay(viewer: JobViewer, run: RunState, action: JobActionKind): boolean {
  if (action === 'retry') return run.userId === viewer.user.id;
  return run.userId === viewer.user.id || viewer.access.all;
}

/**
 * StoryGraph syncs in the Jobs area: each account's pass that pushes reading statuses and progress,
 * and the pause StoryGraph's bot check forces on all of them. Accounts sync side by side.
 */
@Injectable()
export class StorygraphSyncJobSource implements JobSource<StorygraphSyncJobRow>, OnModuleInit {
  readonly type = 'storygraph-sync' as const;
  readonly failedWindowMs = STORYGRAPH_SYNC_FAILED_VISIBLE_MS;
  private readonly logger = new Logger(StorygraphSyncJobSource.name);

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly repo: StorygraphSyncRunsRepository,
    private readonly runs: StorygraphSyncRunsService,
    private readonly sync: StorygraphSyncService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  access(user: RequestUser): JobAccess {
    return {
      own: user.active && (user.isSuperuser || user.permissions.includes(Permission.StorygraphSync)),
      all: user.active && (user.isSuperuser || user.permissions.includes(Permission.ManageAppSettings)),
    };
  }

  async list(query: SourceListQuery): Promise<StorygraphSyncJobRow[]> {
    const rows = await this.repo.pageForJobs({
      view: query.view,
      owner: query.owner === null ? null : { id: query.owner.id },
      cutoffAt: query.cutoffAt,
      after: query.after,
      typeIndex: query.typeIndex,
      limit: query.limit,
    });
    return rows.map((run) => {
      const status = statusOf(run);
      const ended = status === 'completed' || status === 'failed' || status === 'cancelled';
      return {
        nativeId: String(run.id),
        key: run.key,
        run,
        item: {
          kind: run.trigger,
          shape: 'job',
          status,
          reason: reasonOf(run),
          phase: null,
          done: run.processedBooks,
          total: run.totalBooks > 0 ? run.totalBooks : null,
          percent: null,
          position: null,
          requester: { id: run.userId, name: run.requesterName ?? '' },
          cost: null,
          createdAt: run.createdAt.toISOString(),
          startedAt: run.startedAt?.toISOString() ?? null,
          pausedAt: status === 'paused' ? (run.pausedAt?.toISOString() ?? null) : null,
          finishedAt: ended ? (run.finishedAt?.toISOString() ?? null) : null,
          extra: run.failedBooks > 0 ? { failed: run.failedBooks } : null,
        },
      };
    });
  }

  async counts(query: SourceCountQuery): Promise<JobCounts> {
    const counts = await this.repo.countForJobs(query.owner === null ? null : { id: query.owner.id }, query.cutoffAt);
    return { queue: counts.running + counts.paused, needsYou: 0, failed: counts.failed, running: counts.running, queued: 0, paused: counts.paused };
  }

  /** Every sync opens on the StoryGraph settings, where its books and failures are listed. */
  describe(rows: readonly SourceRow[]): Promise<Map<string, JobSubject>> {
    return Promise.resolve(new Map(rows.map((row) => [row.nativeId, { label: null, byline: null, image: null, url: SETTINGS_URL }])));
  }

  actions(row: StorygraphSyncJobRow, viewer: JobViewer): { actions: JobActionKind[]; note: string | null } {
    return {
      actions: (['cancel', 'retry', 'dismiss'] as const).filter((action) => stateAllows(row.run, action) && viewerMay(viewer, row.run, action)),
      note: null,
    };
  }

  async act(action: JobActionKind, nativeIds: string[], viewer: JobViewer): Promise<SourceActionResult[]> {
    const ids = [...new Set(nativeIds.filter((id) => RUN_ID.test(id)).map(Number))];
    const rows = new Map((await this.runs.findByIds(ids)).map((row) => [String(row.id), row]));
    const results = new Map<string, SourceActionResult>();
    for (const id of new Set(nativeIds)) results.set(id, await this.actOn(action, id, rows.get(id) ?? null, viewer));
    return nativeIds.map((id) => results.get(id)!);
  }

  private async actOn(action: JobActionKind, id: string, row: StorygraphSyncRun | null, viewer: JobViewer): Promise<SourceActionResult> {
    const startedAt = Date.now();
    // Another account's sync reads the same as a missing one to a viewer who does not manage the server.
    if (!row || !(viewer.access.all || row.userId === viewer.user.id)) return { id, outcome: 'not-found', status: null };
    if (!stateAllows(row, action)) return { id, outcome: 'skipped', status: statusOf(row) };
    if (!viewerMay(viewer, row, action)) return { id, outcome: 'refused', status: statusOf(row) };
    try {
      switch (action) {
        case 'cancel': {
          // Bound to this run: a newer pass of the same account is left alone, and the answer is the row as it now stands.
          const status = await this.sync.cancelRun(row);
          return { id, outcome: status === 'cancelled' ? 'done' : 'skipped', status };
        }
        case 'retry':
          // A new pass sends every book still pending, the failed run's included; the failed run then leaves Failed.
          if ((await this.sync.syncAll(viewer.user, 'manual')) === 0) return { id, outcome: 'refused', status: 'failed' };
          await this.runs.dismiss(row);
          return { id, outcome: 'done', status: 'failed' };
        case 'dismiss':
          await this.runs.dismiss(row);
          return { id, outcome: 'done', status: 'failed' };
        default:
          return { id, outcome: 'skipped', status: statusOf(row) };
      }
    } catch (error) {
      this.logger.warn(
        `[storygraph.jobs_action] [fail] runId=${id} action=${action} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - StoryGraph sync job action failed`,
      );
      return { id, outcome: 'error', status: statusOf(row) };
    }
  }
}
