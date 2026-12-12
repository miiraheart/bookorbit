import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Permission, type BookCompletion, type JobActionKind, type JobCounts, type JobStatus, type JobSubject } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type {
  JobAccess,
  JobSource,
  JobViewer,
  SourceActionResult,
  SourceCountQuery,
  SourceItem,
  SourceListQuery,
  SourceRow,
} from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { BookCompletionJobsRepository, COMPLETION_RUNNING_STATES, type CompletionJobPageRow } from './book-completion-jobs.repository';
import { BookCompletionService } from './book-completion.service';

export const BOOK_COMPLETE_FAILED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const STALE_MS = 30 * 24 * 60 * 60 * 1000;
const JOB_ID = /^[1-9][0-9]{0,9}$/;

export interface BookCompleteJobRow extends SourceRow {
  completion: CompletionJobPageRow;
}

function holds(user: RequestUser, permission: Permission): boolean {
  return user.active && (user.isSuperuser || user.permissions.includes(permission));
}

export function completionJobStatus(row: Pick<CompletionJobPageRow, 'state' | 'createdAt'>, now: number): JobStatus {
  if (row.state === 'ready') return 'completed';
  if (row.state === 'attention' || row.state === 'failed') return 'failed';
  if (now - row.createdAt.getTime() >= STALE_MS) return 'cancelled';
  return (COMPLETION_RUNNING_STATES as readonly string[]).includes(row.state) ? 'running' : 'queued';
}

/** How far the step under way is: the read-along build, or the furthest download. */
export function completionPercent(completion: BookCompletion): number | null {
  if (completion.state === 'building') return completion.readAlongPercent;
  const downloads = [completion.ebook, completion.audiobook].flatMap((half) =>
    half.download?.status === 'downloading' ? [half.download.percent] : [],
  );
  return downloads.length ? Math.max(...downloads) : null;
}

/**
 * "Complete" books in the Jobs area: one row per book asked for complete, carrying the same halves
 * and steps the Get complete sheet shows. They advance on their own, so no row offers an action.
 */
@Injectable()
export class BookCompleteJobSource implements JobSource<BookCompleteJobRow>, OnModuleInit {
  readonly type = 'book-complete' as const;
  readonly failedWindowMs = BOOK_COMPLETE_FAILED_WINDOW_MS;
  now = () => Date.now();

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly jobs: BookCompletionJobsRepository,
    private readonly completions: BookCompletionService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  access(user: RequestUser): JobAccess {
    return { own: holds(user, Permission.BookRequestAccess), all: holds(user, Permission.ManageBookRequests) };
  }

  async list(query: SourceListQuery): Promise<BookCompleteJobRow[]> {
    const rows = await this.jobs.pageForJobs({ ...query, owner: query.owner ? { id: query.owner.id } : null });
    const presented = new Map((await this.completions.present(rows)).map((completion) => [completion.id, completion]));
    return rows.map((row) => ({ nativeId: String(row.id), key: row.key, completion: row, item: this.item(row, presented.get(row.id)) }));
  }

  async counts(query: SourceCountQuery): Promise<JobCounts> {
    const counts = await this.jobs.countForJobs(query.owner ? { id: query.owner.id } : null, query.cutoffAt);
    return { queue: counts.queue, needsYou: 0, failed: counts.failed, running: counts.running, queued: counts.queue - counts.running, paused: 0 };
  }

  /** The book once one half is on the shelf, otherwise the request that is still on its way. */
  describe(rows: BookCompleteJobRow[]): Promise<Map<string, JobSubject>> {
    const subjects = new Map<string, JobSubject>();
    for (const { nativeId, completion } of rows) {
      const bookId = completion.ebookBookId ?? completion.audiobookBookId;
      const requestId = completion.ebookRequestId ?? completion.audiobookRequestId;
      const url = bookId !== null ? `/book/${bookId}` : requestId !== null ? `/requests/${requestId}` : null;
      subjects.set(nativeId, { label: completion.title, byline: null, url, image: null });
    }
    return Promise.resolve(subjects);
  }

  actions(): { actions: JobActionKind[]; note: string | null } {
    return { actions: [], note: null };
  }

  async act(_action: JobActionKind, nativeIds: string[], viewer: JobViewer): Promise<SourceActionResult[]> {
    const ids = [...new Set(nativeIds.filter((id) => JOB_ID.test(id)).map(Number))];
    const rows = new Map((await this.jobs.findByIds(ids)).map((row) => [String(row.id), row]));
    return nativeIds.map((id) => {
      const row = rows.get(id);
      if (!row || !(viewer.access.all || row.userId === viewer.user.id)) return { id, outcome: 'not-found', status: null };
      return { id, outcome: 'refused', status: completionJobStatus(row, this.now()) };
    });
  }

  private item(row: CompletionJobPageRow, completion: BookCompletion | undefined): SourceItem {
    const status = completionJobStatus(row, this.now());
    const open = status === 'running' || status === 'queued';
    return {
      kind: null,
      shape: 'job',
      status,
      reason: status === 'failed' && row.reason ? row.reason.split(':')[0]! : null,
      phase: open ? row.state : null,
      done: null,
      total: null,
      percent: open && completion ? completionPercent(completion) : null,
      position: null,
      requester: { id: row.userId, name: row.requesterName ?? '' },
      cost: null,
      createdAt: row.createdAt.toISOString(),
      startedAt: status === 'running' ? row.createdAt.toISOString() : null,
      pausedAt: null,
      finishedAt: open ? null : row.updatedAt.toISOString(),
      extra: completion ? { completion } : null,
    };
  }
}
