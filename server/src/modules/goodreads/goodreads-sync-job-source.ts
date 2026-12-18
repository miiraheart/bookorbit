import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Permission, type JobActionKind, type JobCounts, type JobStatus, type JobSubject } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { GoodreadsSyncRun } from '../../db/schema';
import type { JobAccess, JobSource, JobViewer, SourceActionResult, SourceCountQuery, SourceListQuery, SourceRow } from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { GoodreadsSyncRunsRepository, type GoodreadsRunPageRow } from './goodreads-sync-runs.repository';
import { GoodreadsSyncRunsService } from './goodreads-sync-runs.service';
import { GoodreadsSyncService } from './goodreads-sync.service';

/** A failed pass stays in Failed for a week; each source keeps its previous books meanwhile. */
export const GOODREADS_SYNC_FAILED_VISIBLE_MS = 7 * 24 * 60 * 60 * 1000;
const RUN_ID = /^[1-9][0-9]{0,9}$/;
const PAGE_URL = '/goodreads';

type RunState = Pick<GoodreadsSyncRun, 'userId' | 'status' | 'dismissedAt'>;

export interface GoodreadsSyncJobRow extends SourceRow {
  run: GoodreadsRunPageRow;
}

function reasonOf(run: Pick<GoodreadsSyncRun, 'status' | 'errorCode'>): string | null {
  if (run.status === 'paused') return 'paused';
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

/** Only the account a pass belongs to can retry it: it reads that account's sources into its shelves. */
function viewerMay(viewer: JobViewer, run: RunState, action: JobActionKind): boolean {
  if (action === 'retry') return run.userId === viewer.user.id;
  return run.userId === viewer.user.id || viewer.access.all;
}

/**
 * Goodreads sync passes in the Jobs area: each account's pass over the sources the app reads. Every
 * signed-in member sees their own passes (Mira, 2026-12-17); managers of the server see everyone's.
 */
@Injectable()
export class GoodreadsSyncJobSource implements JobSource<GoodreadsSyncJobRow>, OnModuleInit {
  readonly type = 'goodreads-sync' as const;
  readonly failedWindowMs = GOODREADS_SYNC_FAILED_VISIBLE_MS;
  private readonly logger = new Logger(GoodreadsSyncJobSource.name);

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly repo: GoodreadsSyncRunsRepository,
    private readonly runs: GoodreadsSyncRunsService,
    private readonly sync: GoodreadsSyncService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  access(user: RequestUser): JobAccess {
    return {
      own: user.active,
      all: user.active && (user.isSuperuser || user.permissions.includes(Permission.ManageAppSettings)),
    };
  }

  async list(query: SourceListQuery): Promise<GoodreadsSyncJobRow[]> {
    const rows = await this.repo.pageForJobs({
      view: query.view,
      owner: query.owner === null ? null : { id: query.owner.id },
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
          kind: run.trigger,
          shape: 'job',
          status,
          reason: reasonOf(run),
          phase: null,
          done: run.sourcesDone,
          total: run.sourcesTotal > 0 ? run.sourcesTotal : null,
          percent: null,
          position: null,
          requester: { id: run.userId, name: run.requesterName ?? '' },
          cost: null,
          createdAt: run.createdAt.toISOString(),
          startedAt: run.startedAt?.toISOString() ?? null,
          pausedAt: status === 'paused' ? (run.pausedAt?.toISOString() ?? null) : null,
          finishedAt: ended ? (run.finishedAt?.toISOString() ?? null) : null,
          extra: run.sourcesFailed > 0 ? { failed: run.sourcesFailed } : null,
        },
      };
    });
  }

  async counts(query: SourceCountQuery): Promise<JobCounts> {
    const counts = await this.repo.countForJobs(query.owner === null ? null : { id: query.owner.id }, query.cutoffAt);
    return { queue: counts.running + counts.paused, needsYou: 0, failed: counts.failed, running: counts.running, queued: 0, paused: counts.paused };
  }

  /** Every pass opens on the Goodreads page, where its sources and their errors are shown. */
  describe(rows: readonly SourceRow[]): Promise<Map<string, JobSubject>> {
    return Promise.resolve(new Map(rows.map((row) => [row.nativeId, { label: null, byline: null, image: null, url: PAGE_URL }])));
  }

  actions(row: GoodreadsSyncJobRow, viewer: JobViewer): { actions: JobActionKind[]; note: string | null } {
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

  private async actOn(action: JobActionKind, id: string, row: GoodreadsSyncRun | null, viewer: JobViewer): Promise<SourceActionResult> {
    const startedAt = Date.now();
    // Another account's pass reads the same as a missing one to a viewer who does not manage the server.
    if (!row || !(viewer.access.all || row.userId === viewer.user.id)) return { id, outcome: 'not-found', status: null };
    if (!stateAllows(row, action)) return { id, outcome: 'skipped', status: row.status };
    if (!viewerMay(viewer, row, action)) return { id, outcome: 'refused', status: row.status };
    try {
      switch (action) {
        case 'cancel': {
          const result = await this.sync.cancel(row);
          if (result === 'cancelled') return { id, outcome: 'done', status: 'cancelled' };
          return { id, outcome: result === 'stopping' ? 'done' : 'skipped', status: row.status };
        }
        case 'retry':
          if ((await this.sync.request(row.userId, 'retry')) === null) return { id, outcome: 'refused', status: 'failed' };
          await this.runs.dismiss(row);
          return { id, outcome: 'done', status: 'failed' };
        case 'dismiss':
          await this.runs.dismiss(row);
          return { id, outcome: 'done', status: 'failed' };
        default:
          return { id, outcome: 'skipped', status: row.status };
      }
    } catch (error) {
      this.logger.warn(
        `[goodreads.jobs_action] [fail] runId=${id} action=${action} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - goodreads sync job action failed`,
      );
      return { id, outcome: 'error', status: row.status };
    }
  }
}
