import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Permission, type JobActionKind, type JobCounts, type JobStatus, type JobSubject } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { JobAccess, JobSource, JobViewer, SourceActionResult, SourceCountQuery, SourceListQuery, SourceRow } from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { BookRequestBulkJobsRepository, type BulkJobPageRow } from './book-request-bulk-jobs.repository';
import { BookRequestBulkRepository, type BulkBatchRow } from './book-request-bulk.repository';
import { BookRequestBulkService } from './book-request-bulk.service';

/** A batch stopped at the self-serve limit stays in Failed for a week. */
export const BULK_REQUEST_FAILED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const JOB_ID = /^[1-9][0-9]{0,9}$/;

export interface BulkRequestJobRow extends SourceRow {
  batch: BulkJobPageRow;
}

function holds(user: RequestUser, permission: Permission): boolean {
  return user.active && (user.isSuperuser || user.permissions.includes(permission));
}

/** Cancel while it waits or runs, unless a stop is already on its way. */
function canCancel(batch: Pick<BulkBatchRow, 'status' | 'stoppedReason'>): boolean {
  return (batch.status === 'queued' || batch.status === 'running') && batch.stoppedReason === null;
}

/**
 * Bulk requests in the Jobs area: one row per batch of books asked for at once, with how many it
 * has asked for. The books go one at a time across all batches, so a waiting batch has no place in a line.
 */
@Injectable()
export class BulkRequestJobSource implements JobSource<BulkRequestJobRow>, OnModuleInit {
  readonly type = 'bulk-request' as const;
  readonly failedWindowMs = BULK_REQUEST_FAILED_WINDOW_MS;
  private readonly logger = new Logger(BulkRequestJobSource.name);

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly jobs: BookRequestBulkJobsRepository,
    private readonly batches: BookRequestBulkRepository,
    private readonly bulk: BookRequestBulkService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  access(user: RequestUser): JobAccess {
    return { own: holds(user, Permission.BookRequestAccess), all: holds(user, Permission.ManageBookRequests) };
  }

  async list(query: SourceListQuery): Promise<BulkRequestJobRow[]> {
    const rows = await this.jobs.pageForJobs({
      view: query.view,
      owner: query.owner ? { id: query.owner.id } : null,
      cutoffAt: query.cutoffAt,
      after: query.after,
      typeIndex: query.typeIndex,
      limit: query.limit,
    });
    return rows.map((batch) => {
      const status = batch.status as JobStatus;
      const ended = status !== 'queued' && status !== 'running';
      return {
        nativeId: String(batch.id),
        key: batch.key,
        batch,
        item: {
          kind: batch.action,
          shape: 'job',
          status,
          reason: status === 'failed' ? batch.stoppedReason : null,
          phase: status === 'running' && batch.stoppedReason === 'cancelled' ? 'cancelling' : null,
          done: batch.done,
          total: batch.total,
          percent: null,
          position: null,
          requester: { id: batch.userId, name: batch.requesterName ?? '' },
          cost: null,
          createdAt: batch.createdAt.toISOString(),
          startedAt: status === 'queued' ? null : (batch.startedAt?.toISOString() ?? null),
          pausedAt: null,
          finishedAt: ended ? (batch.finishedAt?.toISOString() ?? null) : null,
          extra: batch.failedBooks > 0 ? { failed: batch.failedBooks } : null,
        },
      };
    });
  }

  async counts(query: SourceCountQuery): Promise<JobCounts> {
    const counts = await this.jobs.countForJobs(query.owner ? { id: query.owner.id } : null, query.cutoffAt);
    return { queue: counts.running + counts.queued, needsYou: 0, failed: counts.failed, running: counts.running, queued: counts.queued, paused: 0 };
  }

  /** A batch is about many books, so the row names itself by what it asked for. */
  describe(): Promise<Map<string, JobSubject>> {
    return Promise.resolve(new Map());
  }

  actions(row: BulkRequestJobRow, viewer: JobViewer): { actions: JobActionKind[]; note: string | null } {
    const mayAct = viewer.access.all || row.batch.userId === viewer.user.id;
    return { actions: mayAct && canCancel(row.batch) ? ['cancel'] : [], note: null };
  }

  async act(action: JobActionKind, nativeIds: string[], viewer: JobViewer): Promise<SourceActionResult[]> {
    const ids = [...new Set(nativeIds.filter((id) => JOB_ID.test(id)).map(Number))];
    const rows = new Map((await this.batches.findBatchesByIds(ids)).map((row) => [String(row.id), row]));
    const results = new Map<string, SourceActionResult>();
    for (const id of new Set(nativeIds)) results.set(id, await this.actOn(action, id, rows.get(id) ?? null, viewer));
    return nativeIds.map((id) => results.get(id)!);
  }

  private async actOn(action: JobActionKind, id: string, batch: BulkBatchRow | null, viewer: JobViewer): Promise<SourceActionResult> {
    // Another account's batch reads the same as a missing one to a viewer who does not manage requests.
    if (!batch || !(viewer.access.all || batch.userId === viewer.user.id)) return { id, outcome: 'not-found', status: null };
    const result = (outcome: SourceActionResult['outcome'], current: BulkBatchRow = batch): SourceActionResult => ({
      id,
      outcome,
      status: current.status as JobStatus,
    });
    if (action !== 'cancel' || !canCancel(batch)) return result('skipped');
    try {
      const cancelled = await this.bulk.cancel(batch.id, viewer.user);
      return cancelled ? result('done', cancelled) : result('skipped');
    } catch (error) {
      this.logger.warn(
        `[book_request.bulk_jobs_action] [fail] batchId=${id} action=${action} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - bulk request job action failed`,
      );
      return result('error');
    }
  }
}
