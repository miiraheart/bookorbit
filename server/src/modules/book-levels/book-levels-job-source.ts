import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Permission, type JobActionKind, type JobCounts, type JobExtra, type JobStatus, type JobSubject } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { BookLevelRun } from '../../db/schema';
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
import { BookLevelsRepository, type BookLevelRunPageRow } from './book-levels.repository';
import { BookLevelsService } from './book-levels.service';

/** A failed run stays in Failed for a week. */
export const BOOK_LEVELS_FAILED_VISIBLE_MS = 7 * 24 * 60 * 60 * 1000;
const RUN_ID = /^[1-9][0-9]{0,9}$/;
const SETTINGS_URL = '/settings/account/discover';

export interface BookLevelsJobRow extends SourceRow {
  run: BookLevelRunPageRow;
}

type RunState = Pick<BookLevelRun, 'kind' | 'status' | 'dismissedAt' | 'cancelRequestedAt'>;

function stateAllows(run: RunState, action: JobActionKind): boolean {
  switch (action) {
    case 'cancel':
      return (
        run.status === 'queued' ||
        run.status === 'needs-you' ||
        (run.kind === 'measure' && run.status === 'running' && run.cancelRequestedAt === null)
      );
    case 'retry':
      return (run.status === 'failed' && run.dismissedAt === null) || run.status === 'needs-you';
    case 'dismiss':
      return run.status === 'failed' && run.dismissedAt === null;
    default:
      return false;
  }
}

/** Server work: only the ownerless share of a read holds these rows. */
function coversServerWork(owner: JobOwnerFilter): boolean {
  return owner === null || owner.ownerless;
}

/**
 * Reading level runs in the Jobs area, imports of the word list and measures of the books: the server's own
 * work, seen and handled by the accounts that manage the levels. A running measure is cancelled between
 * books; a running import is one transaction of seconds and is not cancelled midway.
 */
@Injectable()
export class BookLevelsJobSource implements JobSource<BookLevelsJobRow>, OnModuleInit {
  readonly type = 'book-levels' as const;
  readonly failedWindowMs = BOOK_LEVELS_FAILED_VISIBLE_MS;
  private readonly logger = new Logger(BookLevelsJobSource.name);

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly repo: BookLevelsRepository,
    private readonly levels: BookLevelsService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  access(user: RequestUser): JobAccess {
    const manages = user.permissions.includes(Permission.ManageMetadataConfig) || user.permissions.includes(Permission.ManageAppSettings);
    return { own: false, all: user.active && (user.isSuperuser || manages) };
  }

  async list(query: SourceListQuery): Promise<BookLevelsJobRow[]> {
    if (!coversServerWork(query.owner)) return [];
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
      return {
        nativeId: String(run.id),
        key: run.key,
        run,
        item: {
          kind: run.kind,
          shape: 'job',
          status,
          reason: status === 'failed' || status === 'needs-you' ? run.errorCode : null,
          phase: status === 'running' ? run.phase : null,
          done: run.kind === 'measure' && (run.phase === 'measuring' || ended) ? run.processedBooks : null,
          total: run.kind === 'measure' && run.totalBooks > 0 ? run.totalBooks : null,
          percent: null,
          position: null,
          requester: run.requestedByUserId === null ? null : { id: run.requestedByUserId, name: run.requesterName ?? '' },
          cost: null,
          createdAt: run.createdAt.toISOString(),
          startedAt: run.startedAt?.toISOString() ?? null,
          pausedAt: null,
          finishedAt: ended ? (run.finishedAt?.toISOString() ?? null) : null,
          extra: this.extra(run),
        },
      };
    });
  }

  /** A completed import says how many word forms it stored; a measure, how many books it could not read. */
  private extra(run: BookLevelRun): JobExtra | null {
    if (run.kind === 'import') return run.status === 'completed' ? { imported: run.formsImported ?? 0 } : null;
    return run.failedBooks > 0 ? { failed: run.failedBooks } : null;
  }

  async counts(query: SourceCountQuery): Promise<JobCounts> {
    if (!coversServerWork(query.owner)) return { queue: 0, needsYou: 0, failed: 0, running: 0, queued: 0, paused: 0 };
    const counts = await this.repo.countForJobs(query.cutoffAt);
    return {
      queue: counts.running + counts.queued,
      needsYou: counts.needsYou,
      failed: counts.failed,
      running: counts.running,
      queued: counts.queued,
      paused: 0,
    };
  }

  /** Every run opens on the Discover settings, where the word list and the levels are managed. */
  describe(rows: readonly SourceRow[]): Promise<Map<string, JobSubject>> {
    return Promise.resolve(new Map(rows.map((row) => [row.nativeId, { label: null, byline: null, image: null, url: SETTINGS_URL }])));
  }

  actions(row: BookLevelsJobRow, viewer: JobViewer): { actions: JobActionKind[]; note: string | null } {
    if (!viewer.access.all) return { actions: [], note: null };
    return { actions: (['cancel', 'retry', 'dismiss'] as const).filter((action) => stateAllows(row.run, action)), note: null };
  }

  async act(action: JobActionKind, nativeIds: string[], viewer: JobViewer): Promise<SourceActionResult[]> {
    const ids = [...new Set(nativeIds.filter((id) => RUN_ID.test(id)).map(Number))];
    const rows = new Map((await this.repo.findByIds(ids)).map((row) => [String(row.id), row]));
    const results = new Map<string, SourceActionResult>();
    for (const id of new Set(nativeIds)) results.set(id, await this.actOn(action, id, rows.get(id) ?? null, viewer));
    return nativeIds.map((id) => results.get(id)!);
  }

  private async actOn(action: JobActionKind, id: string, row: BookLevelRun | null, viewer: JobViewer): Promise<SourceActionResult> {
    const startedAt = Date.now();
    if (!row || !viewer.access.all) return { id, outcome: 'not-found', status: null };
    if (!stateAllows(row, action)) return { id, outcome: 'skipped', status: row.status };
    try {
      switch (action) {
        case 'cancel': {
          const cancelled = await this.levels.cancel(row.id);
          return { id, outcome: cancelled ? 'done' : 'skipped', status: cancelled?.status ?? row.status };
        }
        case 'retry': {
          // A waiting run is asked again in place; a failed one leaves Failed for a new run.
          if (row.status === 'failed') await this.levels.dismiss(row.id);
          const run = await this.levels.request(row.kind, 'retry', viewer.user.id, row.status === 'failed' ? row.id : null);
          return { id, outcome: 'done', status: run.id === row.id ? run.status : row.status };
        }
        case 'dismiss': {
          await this.levels.dismiss(row.id);
          return { id, outcome: 'done', status: 'failed' };
        }
        default:
          return { id, outcome: 'skipped', status: row.status };
      }
    } catch (error) {
      this.logger.warn(
        `[book_levels.jobs_action] [fail] runId=${id} action=${action} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - reading level job action failed`,
      );
      return { id, outcome: 'error', status: row.status };
    }
  }
}
