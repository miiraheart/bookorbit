import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Permission, type JobActionKind, type JobCounts, type JobStatus, type JobSubject } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { BookJobSubjects } from '../book/book-job-subjects.service';
import type { JobAccess, JobSource, JobViewer, SourceActionResult, SourceCountQuery, SourceListQuery, SourceRow } from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { ReadAlongAutoBuildsRepository, type AutoBuildPageRow, type AutoBuildRow } from './read-along-auto-builds.repository';
import { ReadAlongPairBuildService } from './read-along-pair-build.service';

/** A refused try stays in Failed for a week, unless its owner dismisses it first. */
export const READ_ALONG_AUTO_BUILD_FAILED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const JOB_ID = /^[1-9][0-9]{0,9}$/;

export interface ReadAlongAutoBuildJobRow extends SourceRow {
  attempt: AutoBuildPageRow;
}

function holds(user: RequestUser, permission: Permission): boolean {
  return user.active && (user.isSuperuser || user.permissions.includes(permission));
}

function canDismiss(attempt: Pick<AutoBuildRow, 'status' | 'dismissedAt'>): boolean {
  return attempt.status === 'failed' && attempt.dismissedAt === null;
}

/**
 * Each try of "build read-along automatically for new pairs". The read-along it queues shows as its
 * own read-along job; this row says that the try happened, and why it queued nothing when refused.
 */
@Injectable()
export class ReadAlongAutoBuildJobSource implements JobSource<ReadAlongAutoBuildJobRow>, OnModuleInit {
  readonly type = 'read-along-auto-build' as const;
  readonly failedWindowMs = READ_ALONG_AUTO_BUILD_FAILED_WINDOW_MS;
  private readonly logger = new Logger(ReadAlongAutoBuildJobSource.name);

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly attempts: ReadAlongAutoBuildsRepository,
    private readonly builds: ReadAlongPairBuildService,
    private readonly subjects: BookJobSubjects,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  access(user: RequestUser): JobAccess {
    return { own: holds(user, Permission.LibraryGenerateReadAloud), all: holds(user, Permission.ManageAppSettings) };
  }

  async list(query: SourceListQuery): Promise<ReadAlongAutoBuildJobRow[]> {
    const rows = await this.attempts.pageForJobs({
      view: query.view,
      owner: query.owner ? { id: query.owner.id } : null,
      cutoffAt: query.cutoffAt,
      after: query.after,
      typeIndex: query.typeIndex,
      limit: query.limit,
    });
    return rows.map((attempt) => {
      const status = attempt.status as JobStatus;
      return {
        nativeId: String(attempt.id),
        key: attempt.key,
        attempt,
        item: {
          kind: null,
          shape: 'job',
          status,
          reason: status === 'failed' ? (attempt.errorCode ?? 'error') : null,
          phase: null,
          done: null,
          total: null,
          percent: null,
          position: null,
          requester: { id: attempt.userId, name: attempt.requesterName ?? '' },
          cost: null,
          createdAt: attempt.createdAt.toISOString(),
          startedAt: attempt.createdAt.toISOString(),
          pausedAt: null,
          finishedAt: status === 'running' ? null : (attempt.finishedAt?.toISOString() ?? null),
          extra: null,
        },
      };
    });
  }

  async counts(query: SourceCountQuery): Promise<JobCounts> {
    const counts = await this.attempts.countForJobs(query.owner ? { id: query.owner.id } : null, query.cutoffAt);
    return { queue: counts.running, needsYou: 0, failed: counts.failed, running: counts.running, queued: 0, paused: 0 };
  }

  /** The audiobook of the pair, when the viewer may still open it. */
  async describe(rows: ReadAlongAutoBuildJobRow[], viewer: JobViewer): Promise<Map<string, JobSubject>> {
    const ids = rows.map((row) => row.attempt.audiobookBookId).filter((id): id is number => id !== null);
    if (ids.length === 0) return new Map();
    const books = await this.subjects.describe(ids, { user: viewer.user, manages: viewer.access.all });
    const subjects = new Map<string, JobSubject>();
    for (const row of rows) {
      const book = row.attempt.audiobookBookId !== null ? books.get(row.attempt.audiobookBookId) : undefined;
      if (book) subjects.set(row.nativeId, book);
    }
    return subjects;
  }

  actions(row: ReadAlongAutoBuildJobRow, viewer: JobViewer): { actions: JobActionKind[]; note: string | null } {
    const mayAct = viewer.access.all || row.attempt.userId === viewer.user.id;
    return { actions: mayAct && canDismiss(row.attempt) ? ['dismiss'] : [], note: null };
  }

  async act(action: JobActionKind, nativeIds: string[], viewer: JobViewer): Promise<SourceActionResult[]> {
    const ids = [...new Set(nativeIds.filter((id) => JOB_ID.test(id)).map(Number))];
    const rows = new Map((await this.attempts.findByIds(ids)).map((row) => [String(row.id), row]));
    const results: SourceActionResult[] = [];
    for (const id of nativeIds) {
      const attempt = rows.get(id);
      // Another account's try reads the same as a missing one to a viewer who does not manage the server.
      if (!attempt || !(viewer.access.all || attempt.userId === viewer.user.id)) {
        results.push({ id, outcome: 'not-found', status: null });
        continue;
      }
      const status = attempt.status as JobStatus;
      if (action !== 'dismiss' || !canDismiss(attempt)) {
        results.push({ id, outcome: 'skipped', status });
        continue;
      }
      try {
        const dismissed = await this.builds.dismiss(attempt.id);
        results.push({ id, outcome: dismissed ? 'done' : 'skipped', status });
      } catch (error) {
        this.logger.warn(
          `[read_along.auto_build_jobs_action] [fail] attemptId=${id} action=${action} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - automatic build job action failed`,
        );
        results.push({ id, outcome: 'error', status });
      }
    }
    return results;
  }
}
