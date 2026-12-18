import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Permission, type JobActionKind, type JobCounts, type JobExtra, type JobStatus, type JobSubject } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { BookJobSubjects } from '../book/book-job-subjects.service';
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
import { BookCompletionJobsRepository, type CompletionJobPageRow } from './book-completion-jobs.repository';
import type { CompletionRow } from './book-completion.repository';
import { BookCompletionService } from './book-completion.service';
import { completionChangedAt, completionJobStatus } from './completion-job-states';

export const BOOK_COMPLETE_FAILED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const JOB_ID = /^[1-9][0-9]{0,9}$/;

type CompletionAction = 'cancel' | 'retry' | 'dismiss';

/** What a "complete" in this status allows: cancel while it runs or needs a person, retry a stop a person can fix, dismiss a failed one. */
function stateAllows(
  row: Pick<CompletionRow, 'state' | 'createdAt' | 'dismissedAt'>,
  action: JobActionKind,
  now: number,
): action is CompletionAction {
  const status = completionJobStatus(row, now);
  switch (action) {
    case 'cancel':
      return status === 'running' || status === 'needs-you';
    case 'retry':
      return status === 'needs-you' && row.state === 'attention';
    case 'dismiss':
      return status === 'failed' && row.dismissedAt === null;
    default:
      return false;
  }
}

export interface BookCompleteJobRow extends SourceRow {
  completion: CompletionJobPageRow;
}

function holds(user: RequestUser, permission: Permission): boolean {
  return user.active && (user.isSuperuser || user.permissions.includes(permission));
}

/** A stored reason is a code, sometimes followed by the service's own sentence after a colon. */
/** The requests an open "complete" follows; null when it has none. */
function requestsOf(row: Pick<CompletionJobPageRow, 'ebookRequestId' | 'audiobookRequestId'>): JobExtra | null {
  const extra: JobExtra = {
    ...(row.ebookRequestId !== null ? { ebookRequestId: row.ebookRequestId } : {}),
    ...(row.audiobookRequestId !== null ? { audiobookRequestId: row.audiobookRequestId } : {}),
  };
  return Object.keys(extra).length > 0 ? extra : null;
}

function reasonCode(row: Pick<CompletionJobPageRow, 'state' | 'reason'>, status: JobStatus): string | null {
  if (status !== 'failed' && status !== 'needs-you') return null;
  if (row.state === 'review') return 'review';
  return row.reason ? row.reason.split(':')[0]!.trim() || null : null;
}

/**
 * "Complete" books in the Jobs area: one row per book asked for complete. The pass every minute
 * moves them on by itself; one that needs a person says why, and one that stopped says why too.
 */
@Injectable()
export class BookCompleteJobSource implements JobSource<BookCompleteJobRow>, OnModuleInit {
  readonly type = 'book-complete' as const;
  readonly failedWindowMs = BOOK_COMPLETE_FAILED_WINDOW_MS;
  private readonly logger = new Logger(BookCompleteJobSource.name);
  now = () => Date.now();

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly jobs: BookCompletionJobsRepository,
    private readonly subjects: BookJobSubjects,
    private readonly completions: BookCompletionService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  access(user: RequestUser): JobAccess {
    return { own: holds(user, Permission.BookRequestAccess), all: holds(user, Permission.ManageBookRequests) };
  }

  async list(query: SourceListQuery): Promise<BookCompleteJobRow[]> {
    const rows = await this.jobs.pageForJobs({
      view: query.view,
      owner: query.owner ? { id: query.owner.id } : null,
      cutoffAt: query.cutoffAt,
      after: query.after,
      typeIndex: query.typeIndex,
      limit: query.limit,
    });
    return rows.map((row) => ({ nativeId: String(row.id), key: row.key, completion: row, item: this.item(row) }));
  }

  async counts(query: SourceCountQuery): Promise<JobCounts> {
    const counts = await this.jobs.countForJobs(query.owner ? { id: query.owner.id } : null, query.cutoffAt);
    return { queue: counts.running, needsYou: counts.needsYou, failed: counts.failed, running: counts.running, queued: 0, paused: 0 };
  }

  /** The book once a half is on the shelf and the viewer may open it, otherwise the request still on its way. */
  async describe(rows: BookCompleteJobRow[], viewer: JobViewer): Promise<Map<string, JobSubject>> {
    const bookOf = (row: CompletionJobPageRow) => row.audiobookBookId ?? row.ebookBookId;
    const ids = rows.map(({ completion }) => bookOf(completion)).filter((id): id is number => id !== null);
    const books =
      ids.length > 0 ? await this.subjects.describe(ids, { user: viewer.user, manages: viewer.access.all }) : new Map<number, JobSubject>();
    const subjects = new Map<string, JobSubject>();
    for (const { nativeId, completion } of rows) {
      const bookId = bookOf(completion);
      const book = bookId !== null ? books.get(bookId) : undefined;
      if (book) {
        subjects.set(nativeId, book);
        continue;
      }
      const requestId = completion.ebookRequestId ?? completion.audiobookRequestId;
      subjects.set(nativeId, { label: completion.title, byline: null, url: requestId !== null ? `/requests/${requestId}` : null, image: null });
    }
    return subjects;
  }

  /** The owner, or whoever manages everyone's requests, may act; the list query already left out rows the viewer may not see. */
  actions(row: BookCompleteJobRow, viewer: JobViewer): { actions: JobActionKind[]; note: string | null } {
    if (!(viewer.access.all || row.completion.userId === viewer.user.id)) return { actions: [], note: null };
    const now = this.now();
    return { actions: (['cancel', 'retry', 'dismiss'] as const).filter((action) => stateAllows(row.completion, action, now)), note: null };
  }

  async act(action: JobActionKind, nativeIds: string[], viewer: JobViewer): Promise<SourceActionResult[]> {
    const ids = [...new Set(nativeIds.filter((id) => JOB_ID.test(id)).map(Number))];
    const rows = new Map((await this.jobs.findByIds(ids)).map((row) => [String(row.id), row]));
    const results = new Map<string, SourceActionResult>();
    for (const id of new Set(nativeIds)) results.set(id, await this.actOn(action, id, rows.get(id) ?? null, viewer));
    return nativeIds.map((id) => results.get(id)!);
  }

  private async actOn(action: JobActionKind, id: string, row: CompletionRow | null, viewer: JobViewer): Promise<SourceActionResult> {
    // Another account's "complete" reads the same as a missing one to a viewer who does not manage requests.
    if (!row || !(viewer.access.all || row.userId === viewer.user.id)) return { id, outcome: 'not-found', status: null };
    const result = (outcome: SourceActionResult['outcome'], current: CompletionRow = row): SourceActionResult => ({
      id,
      outcome,
      status: completionJobStatus(current, this.now()),
    });
    if (!stateAllows(row, action, this.now())) return result('skipped');
    try {
      const changed =
        action === 'cancel'
          ? await this.completions.cancel(row.id, viewer.user)
          : action === 'retry'
            ? await this.completions.retry(row.id)
            : await this.completions.dismiss(row.id);
      return changed ? result('done', changed) : result('skipped');
    } catch (error) {
      this.logger.warn(
        `[book_completion.jobs_action] [fail] completionId=${id} action=${action} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - book completion job action failed`,
      );
      return result('error');
    }
  }

  private item(row: CompletionJobPageRow): SourceItem {
    const status = completionJobStatus(row, this.now());
    const open = status === 'running' || status === 'needs-you';
    return {
      kind: null,
      shape: 'job',
      status,
      reason: reasonCode(row, status),
      phase: status === 'running' ? row.state : null,
      done: null,
      total: null,
      percent: null,
      position: null,
      requester: { id: row.userId, name: row.requesterName ?? '' },
      cost: null,
      createdAt: row.createdAt.toISOString(),
      startedAt: status === 'running' ? row.createdAt.toISOString() : null,
      pausedAt: null,
      finishedAt: open ? null : completionChangedAt(row, this.now()).toISOString(),
      extra: open ? requestsOf(row) : null,
    };
  }
}
