import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Permission, type JobActionKind, type JobCounts, type JobStatus, type JobSubject } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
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
import { ReadAlongBookStatesService } from './read-along-book-states.service';
import { ReadAlongStateRefreshesRepository, type StateRefreshPageRow, type StateRefreshRow } from './read-along-state-refreshes.repository';

/** A failed refresh stays in Failed for a week, unless a person retries it first. */
export const READ_ALONG_STATES_FAILED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const JOB_ID = /^[1-9][0-9]{0,9}$/;
const NO_COUNTS: JobCounts = { queue: 0, needsYou: 0, failed: 0, running: 0, queued: 0, paused: 0 };

export interface ReadAlongStatesJobRow extends SourceRow {
  run: StateRefreshPageRow;
}

/** The refreshes belong to nobody: they show where ownerless work shows. */
function coversOwnerless(owner: JobOwnerFilter): boolean {
  return owner === null || owner.ownerless;
}

function canRetry(run: Pick<StateRefreshRow, 'status' | 'dismissedAt'>): boolean {
  return run.status === 'failed' && run.dismissedAt === null;
}

/**
 * Refreshes of the read-along state of every book, the one the cover marks and the library filters
 * read: after boot, every five minutes and after each pair write. Ownerless; seen by those who make
 * read-alongs or manage the server, and a failed one can be retried.
 */
@Injectable()
export class ReadAlongStatesJobSource implements JobSource<ReadAlongStatesJobRow>, OnModuleInit {
  readonly type = 'read-along-states' as const;
  readonly failedWindowMs = READ_ALONG_STATES_FAILED_WINDOW_MS;
  private readonly logger = new Logger(ReadAlongStatesJobSource.name);

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly runs: ReadAlongStateRefreshesRepository,
    private readonly states: ReadAlongBookStatesService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  access(user: RequestUser): JobAccess {
    const all =
      user.active &&
      (user.isSuperuser || user.permissions.includes(Permission.ManageAppSettings) || user.permissions.includes(Permission.LibraryGenerateReadAloud));
    return { own: false, all };
  }

  async list(query: SourceListQuery): Promise<ReadAlongStatesJobRow[]> {
    if (!coversOwnerless(query.owner)) return [];
    const rows = await this.runs.pageForJobs({
      view: query.view,
      cutoffAt: query.cutoffAt,
      after: query.after,
      typeIndex: query.typeIndex,
      limit: query.limit,
    });
    return rows.map((run) => {
      const status = run.status as JobStatus;
      const ended = status === 'completed' || status === 'failed';
      return {
        nativeId: String(run.id),
        key: run.key,
        run,
        item: {
          kind: run.trigger,
          shape: 'job',
          status,
          reason: status === 'failed' ? (run.errorCode ?? 'error') : null,
          phase: null,
          done: null,
          total: null,
          percent: null,
          position: null,
          requester: null,
          cost: null,
          createdAt: run.createdAt.toISOString(),
          startedAt: run.startedAt?.toISOString() ?? null,
          pausedAt: null,
          finishedAt: ended ? (run.finishedAt?.toISOString() ?? null) : null,
          extra: null,
        },
      };
    });
  }

  async counts(query: SourceCountQuery): Promise<JobCounts> {
    if (!coversOwnerless(query.owner)) return NO_COUNTS;
    const counts = await this.runs.countForJobs(query.cutoffAt);
    return { queue: counts.running + counts.queued, needsYou: 0, failed: counts.failed, running: counts.running, queued: counts.queued, paused: 0 };
  }

  /** Every book at once, so the row names itself. */
  describe(): Promise<Map<string, JobSubject>> {
    return Promise.resolve(new Map());
  }

  actions(row: ReadAlongStatesJobRow, viewer: JobViewer): { actions: JobActionKind[]; note: string | null } {
    return { actions: viewer.access.all && canRetry(row.run) ? ['retry'] : [], note: null };
  }

  async act(action: JobActionKind, nativeIds: string[], viewer: JobViewer): Promise<SourceActionResult[]> {
    const ids = [...new Set(nativeIds.filter((id) => JOB_ID.test(id)).map(Number))];
    const rows = viewer.access.all
      ? new Map((await this.runs.findByIds(ids)).map((row) => [String(row.id), row]))
      : new Map<string, StateRefreshRow>();
    const results: SourceActionResult[] = [];
    for (const id of nativeIds) {
      const run = rows.get(id);
      if (!run) {
        results.push({ id, outcome: 'not-found', status: null });
        continue;
      }
      if (action !== 'retry' || !canRetry(run)) {
        results.push({ id, outcome: 'skipped', status: run.status as JobStatus });
        continue;
      }
      try {
        const retried = await this.states.retry(run.id);
        results.push({ id, outcome: retried ? 'done' : 'skipped', status: run.status as JobStatus });
      } catch (error) {
        this.logger.warn(
          `[read_aloud.book_states_jobs_action] [fail] runId=${id} action=${action} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - read-along states job action failed`,
        );
        results.push({ id, outcome: 'error', status: run.status as JobStatus });
      }
    }
    return results;
  }
}
