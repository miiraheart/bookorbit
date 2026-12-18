import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Permission, type JobActionKind, type JobCounts, type JobStatus, type JobSubject } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { DiscoverRefreshRun } from '../../db/schema';
import type { JobAccess, JobSource, JobViewer, SourceActionResult, SourceCountQuery, SourceListQuery, SourceRow } from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { DiscoverRefreshRunsRepository, type DiscoverRunPageRow } from './discover-refresh-runs.repository';
import { DiscoverRefreshRunsService } from './discover-refresh-runs.service';
import { DiscoverRefreshService } from './discover-refresh.service';

/** A failed refresh stays in Failed for a week; the next night's pass reads the feeds again anyway. */
export const DISCOVER_REFRESH_FAILED_VISIBLE_MS = 7 * 24 * 60 * 60 * 1000;
const RUN_ID = /^[1-9][0-9]{0,9}$/;
const MAX_RUN_ID = 2_147_483_647;

function runId(id: string): number | null {
  return RUN_ID.test(id) && Number(id) <= MAX_RUN_ID ? Number(id) : null;
}
/** Where the refresh button and its status are. */
const SETTINGS_URL = '/discover';

export interface DiscoverRefreshJobRow extends SourceRow {
  run: DiscoverRunPageRow;
}

/** The same rule the refresh button and its endpoints use. */
function configures(user: RequestUser): boolean {
  return user.active && (user.isSuperuser || user.permissions.includes(Permission.ManageMetadataConfig));
}

function stateAllows(run: Pick<DiscoverRefreshRun, 'status' | 'dismissedAt'>, action: JobActionKind): boolean {
  return (action === 'retry' || action === 'dismiss') && run.status === 'failed' && run.dismissedAt === null;
}

/**
 * Discover refreshes in the Jobs area: the nightly pass (and a full one an admin starts), and the slow pass for the
 * French sites. One runs at a time across the server; they belong to no account, so only those who run Discover see them.
 */
@Injectable()
export class DiscoverRefreshJobSource implements JobSource<DiscoverRefreshJobRow>, OnModuleInit {
  readonly type = 'discover-refresh' as const;
  readonly failedWindowMs = DISCOVER_REFRESH_FAILED_VISIBLE_MS;
  private readonly logger = new Logger(DiscoverRefreshJobSource.name);

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly repo: DiscoverRefreshRunsRepository,
    private readonly runs: DiscoverRefreshRunsService,
    private readonly refresh: DiscoverRefreshService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  access(user: RequestUser): JobAccess {
    return {
      own: false,
      all:
        user.active &&
        (user.isSuperuser || user.permissions.includes(Permission.ManageMetadataConfig) || user.permissions.includes(Permission.ManageAppSettings)),
    };
  }

  async list(query: SourceListQuery): Promise<DiscoverRefreshJobRow[]> {
    const rows = await this.repo.pageForJobs({
      view: query.view,
      owner: query.owner,
      cutoffAt: query.cutoffAt,
      after: query.after,
      typeIndex: query.typeIndex,
      limit: query.limit,
    });
    return rows.map((run) => {
      const status: JobStatus = run.status;
      return {
        nativeId: String(run.id),
        key: run.key,
        run,
        item: {
          kind: run.kind,
          shape: 'job',
          status,
          reason: status === 'failed' ? run.errorCode : null,
          phase: null,
          done: run.feedsOk + run.feedsFailed,
          total: null,
          percent: null,
          position: null,
          requester: run.requestedBy === null ? null : { id: run.requestedBy, name: run.requesterName ?? '' },
          cost: null,
          createdAt: run.createdAt.toISOString(),
          startedAt: run.startedAt.toISOString(),
          pausedAt: null,
          finishedAt: status === 'running' ? null : (run.finishedAt?.toISOString() ?? null),
          extra: run.feedsFailed > 0 ? { failed: run.feedsFailed } : null,
        },
      };
    });
  }

  async counts(query: SourceCountQuery): Promise<JobCounts> {
    const counts = await this.repo.countForJobs(query.owner, query.cutoffAt);
    return { queue: counts.running, needsYou: 0, failed: counts.failed, running: counts.running, queued: 0, paused: 0 };
  }

  describe(rows: readonly SourceRow[], viewer: JobViewer): Promise<Map<string, JobSubject>> {
    const url = configures(viewer.user) ? SETTINGS_URL : null;
    return Promise.resolve(new Map(rows.map((row) => [row.nativeId, { label: null, byline: null, image: null, url }])));
  }

  actions(row: DiscoverRefreshJobRow, viewer: JobViewer): { actions: JobActionKind[]; note: string | null } {
    const applicable = (['retry', 'dismiss'] as const).filter((action) => stateAllows(row.run, action));
    if (configures(viewer.user) || applicable.length === 0) return { actions: configures(viewer.user) ? [...applicable] : [], note: null };
    return { actions: [], note: 'metadata-config' };
  }

  async act(action: JobActionKind, nativeIds: string[], viewer: JobViewer): Promise<SourceActionResult[]> {
    const ids = [...new Set(nativeIds.map(runId).filter((id) => id !== null))];
    const rows = new Map((await this.runs.findByIds(ids)).map((row) => [String(row.id), row]));
    const results = new Map<string, SourceActionResult>();
    for (const id of new Set(nativeIds)) results.set(id, await this.actOn(action, id, rows.get(id) ?? null, viewer));
    return nativeIds.map((id) => results.get(id)!);
  }

  private async actOn(action: JobActionKind, id: string, row: DiscoverRefreshRun | null, viewer: JobViewer): Promise<SourceActionResult> {
    const startedAt = Date.now();
    if (!row || !viewer.access.all) return { id, outcome: 'not-found', status: null };
    if (!stateAllows(row, action)) return { id, outcome: 'skipped', status: row.status };
    if (!configures(viewer.user)) return { id, outcome: 'refused', status: row.status };
    try {
      if (action === 'retry') {
        // A new pass of the same kind; one already running keeps going and this one is skipped.
        if (this.refresh.status().running) return { id, outcome: 'skipped', status: row.status };
        if (row.kind === 'slow') void this.refresh.slowPass(viewer.user.id).catch((err: unknown) => this.retryFailed(id, err));
        else this.refresh.start(row.kind !== 'nightly', viewer.user.id, row.kind === 'source' ? (row.source ?? undefined) : undefined);
      }
      await this.runs.dismiss(row);
      return { id, outcome: 'done', status: row.status };
    } catch (error) {
      this.logger.warn(
        `[discover.refresh_jobs_action] [fail] runId=${id} action=${action} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - Discover refresh job action failed`,
      );
      return { id, outcome: 'error', status: row.status };
    }
  }

  private retryFailed(id: string, err: unknown): void {
    this.logger.error(
      `[discover.refresh_jobs_action] [fail] runId=${id} action=retry errorClass=${err instanceof Error ? err.constructor.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - slow pass retry failed`,
    );
  }
}
