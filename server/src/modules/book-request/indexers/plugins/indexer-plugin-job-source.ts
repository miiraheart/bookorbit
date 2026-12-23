import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { JobActionKind, JobCounts, JobStatus, JobSubject } from '@bookorbit/types';

import type { RequestUser } from '../../../../common/types/request-user';
import { sanitizeLogValue } from '../../../../common/utils/log-sanitize.utils';
import type { RequestIndexerPluginRun } from '../../../../db/schema';
import type { JobAccess, JobSource, JobViewer, SourceActionResult, SourceCountQuery, SourceListQuery, SourceRow } from '../../../jobs/job-source';
import { JobSourceRegistry } from '../../../jobs/job-source.registry';
import { pluginRequesterOf, type PluginRequester } from './plugin-install.service';
import { PluginRestoreService } from './plugin-restore.service';
import { PluginRunsRepository, type PluginRunPageRow } from './plugin-runs.repository';
import { PluginRunsService } from './plugin-runs.service';
import { PluginUpdateService } from './plugin-update.service';

/** A failed plugin change stays in Failed for a week; the plugin that was running before it still runs. */
export const INDEXER_PLUGIN_FAILED_VISIBLE_MS = 7 * 24 * 60 * 60 * 1000;
const RUN_ID = /^[1-9][0-9]{0,9}$/;
const SETTINGS_URL = '/settings/admin/requests';
/** A retry fetches the published update again, or rereads the kept file. An uploaded file is gone once its run ends. */
const RETRYABLE_ERRORS = new Set(['interrupted', 'fetch-failed', 'check-failed', 'timed-out']);

export interface IndexerPluginJobRow extends SourceRow {
  run: PluginRunPageRow;
}

type RunState = Pick<RequestIndexerPluginRun, 'kind' | 'status' | 'errorCode' | 'dismissedAt'>;

/** Versions are data, not wording: "3.0.0 → 3.1.0", one side alone, or the plugin type when neither is known. */
function versionsOf(run: Pick<RequestIndexerPluginRun, 'fromVersion' | 'toVersion' | 'pluginType'>): string {
  if (run.fromVersion && run.toVersion) return run.fromVersion === run.toVersion ? run.toVersion : `${run.fromVersion} → ${run.toVersion}`;
  return run.toVersion ?? run.fromVersion ?? run.pluginType;
}

function retryable(run: RunState): boolean {
  return run.kind !== 'install' && run.errorCode !== null && RETRYABLE_ERRORS.has(run.errorCode);
}

function stateAllows(run: RunState, action: JobActionKind): boolean {
  switch (action) {
    case 'cancel':
      return run.status === 'queued';
    case 'retry':
      return run.status === 'failed' && run.dismissedAt === null && retryable(run);
    case 'dismiss':
      return run.status === 'failed' && run.dismissedAt === null;
    default:
      return false;
  }
}

/** Replacing a plugin file cannot be stopped halfway; it ends within minutes either way. */
function noteFor(run: RunState): string | null {
  return run.status === 'running' ? 'indexer-plugin-running' : null;
}

/**
 * Plugin installs, updates and restores in the Jobs area. Only an administrator can change what
 * code the server runs, so only an administrator sees these and acts on them, and every action
 * checks that again rather than trusting the list it came from.
 */
@Injectable()
export class IndexerPluginJobSource implements JobSource<IndexerPluginJobRow>, OnModuleInit {
  readonly type = 'indexer-plugin' as const;
  readonly failedWindowMs = INDEXER_PLUGIN_FAILED_VISIBLE_MS;
  private readonly logger = new Logger(IndexerPluginJobSource.name);

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly repo: PluginRunsRepository,
    private readonly runs: PluginRunsService,
    private readonly updates: PluginUpdateService,
    private readonly restores: PluginRestoreService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  access(user: RequestUser): JobAccess {
    const administrator = user.active && user.isSuperuser;
    return { own: administrator, all: administrator };
  }

  async list(query: SourceListQuery): Promise<IndexerPluginJobRow[]> {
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
      const ended = status === 'completed' || status === 'failed' || status === 'cancelled';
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
          done: null,
          total: null,
          percent: null,
          position: null,
          requester: run.requestedByUserId === null ? null : { id: run.requestedByUserId, name: run.requesterName ?? '' },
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
    const counts = await this.repo.countForJobs(query.owner, query.cutoffAt);
    return { queue: counts.running + counts.queued, needsYou: 0, failed: counts.failed, running: counts.running, queued: counts.queued, paused: 0 };
  }

  /** Every run names its plugin and opens on the request sources settings, where plugins are managed. */
  describe(rows: IndexerPluginJobRow[]): Promise<Map<string, JobSubject>> {
    return Promise.resolve(
      new Map(
        rows.map((row) => [
          row.nativeId,
          { label: row.run.label ?? row.run.pluginType, byline: versionsOf(row.run), image: null, url: SETTINGS_URL },
        ]),
      ),
    );
  }

  actions(row: IndexerPluginJobRow, viewer: JobViewer): { actions: JobActionKind[]; note: string | null } {
    if (!viewer.access.all) return { actions: [], note: null };
    return { actions: (['cancel', 'retry', 'dismiss'] as const).filter((action) => stateAllows(row.run, action)), note: noteFor(row.run) };
  }

  async act(action: JobActionKind, nativeIds: string[], viewer: JobViewer): Promise<SourceActionResult[]> {
    const ids = [...new Set(nativeIds.filter((id) => RUN_ID.test(id)).map(Number))];
    const rows = new Map((await this.runs.findByIds(ids)).map((row) => [String(row.id), row]));
    const results = new Map<string, SourceActionResult>();
    for (const id of new Set(nativeIds)) results.set(id, await this.actOn(action, id, rows.get(id) ?? null, viewer));
    return nativeIds.map((id) => results.get(id)!);
  }

  private async actOn(action: JobActionKind, id: string, row: RequestIndexerPluginRun | null, viewer: JobViewer): Promise<SourceActionResult> {
    const startedAt = Date.now();
    if (!row || !(viewer.user.active && viewer.user.isSuperuser)) return { id, outcome: 'not-found', status: null };
    if (!stateAllows(row, action)) return { id, outcome: 'skipped', status: row.status };
    try {
      switch (action) {
        case 'cancel': {
          const cancelled = await this.runs.cancel(row);
          return { id, outcome: cancelled ? 'done' : 'skipped', status: cancelled?.status ?? row.status };
        }
        case 'retry':
          await this.retry(row, pluginRequesterOf(viewer.user));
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
        `[request_indexer.plugin_jobs_action] [fail] runId=${id} action=${action} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} ` +
          `error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - plugin job action failed`,
      );
      return { id, outcome: 'error', status: row.status };
    }
  }

  /** A new run does the work again, in the name of the administrator who asked; the failed one then leaves Failed. */
  private async retry(row: RequestIndexerPluginRun, requester: PluginRequester): Promise<void> {
    if (row.kind === 'restore') await this.restores.restore(row.directory, requester);
    else await this.updates.checkAndInstall(row.pluginType, requester);
  }
}
