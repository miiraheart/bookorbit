import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Permission, type JobActionKind, type JobCounts, type JobStatus, type JobSubject } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { WordsUpkeepRunRow } from '../../db/schema';
import type { JobAccess, JobSource, JobViewer, SourceActionResult, SourceCountQuery, SourceListQuery, SourceRow } from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { WordsUpkeepRepository, type WordsUpkeepPageRow } from './words-upkeep.repository';
import { WordsUpkeepService } from './words-upkeep.service';

/** A failed run stays in Failed for a week; the task runs again the next day anyway. */
export const WORDS_UPKEEP_FAILED_VISIBLE_MS = 7 * 24 * 60 * 60 * 1000;
const RUN_ID = /^[1-9][0-9]{0,9}$/;

export interface WordsUpkeepJobRow extends SourceRow {
  run: WordsUpkeepPageRow;
}

function failedOpen(run: Pick<WordsUpkeepRunRow, 'status' | 'dismissedAt'>): boolean {
  return run.status === 'failed' && run.dismissedAt === null;
}

/**
 * The Words module's daily upkeep in the Jobs area: the Reverso check and the lookup cache sweep.
 * Ownerless: it serves every reader, so only those who manage the server see it, retry or dismiss it.
 */
@Injectable()
export class WordsUpkeepJobSource implements JobSource<WordsUpkeepJobRow>, OnModuleInit {
  readonly type = 'words-upkeep' as const;
  readonly failedWindowMs = WORDS_UPKEEP_FAILED_VISIBLE_MS;
  private readonly logger = new Logger(WordsUpkeepJobSource.name);

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly runs: WordsUpkeepRepository,
    private readonly upkeep: WordsUpkeepService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  access(user: RequestUser): JobAccess {
    return { own: false, all: user.active && (user.isSuperuser || user.permissions.includes(Permission.ManageAppSettings)) };
  }

  async list(query: SourceListQuery): Promise<WordsUpkeepJobRow[]> {
    const rows = await this.runs.pageForJobs({
      view: query.view,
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
          kind: run.task,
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
          startedAt: run.createdAt.toISOString(),
          pausedAt: null,
          finishedAt: status === 'running' ? null : (run.finishedAt?.toISOString() ?? null),
          extra: null,
        },
      };
    });
  }

  async counts(query: SourceCountQuery): Promise<JobCounts> {
    const counts = await this.runs.countForJobs(query.cutoffAt);
    return { queue: counts.running, needsYou: 0, failed: counts.failed, running: counts.running, queued: 0, paused: 0 };
  }

  describe(rows: readonly SourceRow[]): Promise<Map<string, JobSubject>> {
    return Promise.resolve(new Map(rows.map((row) => [row.nativeId, { label: null, byline: null, image: null, url: null }])));
  }

  actions(row: WordsUpkeepJobRow, viewer: JobViewer): { actions: JobActionKind[]; note: string | null } {
    return { actions: viewer.access.all && failedOpen(row.run) ? ['retry', 'dismiss'] : [], note: null };
  }

  async act(action: JobActionKind, nativeIds: string[], viewer: JobViewer): Promise<SourceActionResult[]> {
    const ids = [...new Set(nativeIds.filter((id) => RUN_ID.test(id)).map(Number))];
    const rows = viewer.access.all
      ? new Map((await this.runs.findByIds(ids)).map((row) => [String(row.id), row]))
      : new Map<string, WordsUpkeepRunRow>();
    const results: SourceActionResult[] = [];
    for (const id of nativeIds) results.push(await this.actOn(action, id, rows.get(id) ?? null));
    return results;
  }

  private async actOn(action: JobActionKind, id: string, run: WordsUpkeepRunRow | null): Promise<SourceActionResult> {
    const startedAt = Date.now();
    if (!run) return { id, outcome: 'not-found', status: null };
    if ((action !== 'retry' && action !== 'dismiss') || !failedOpen(run)) return { id, outcome: 'skipped', status: run.status };
    try {
      const done = action === 'retry' ? await this.upkeep.retry(run.id) : await this.upkeep.dismiss(run.id);
      return { id, outcome: done ? 'done' : 'skipped', status: run.status };
    } catch (error) {
      this.logger.warn(
        `[words.upkeep_action] [fail] runId=${id} action=${action} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - words upkeep action failed`,
      );
      return { id, outcome: 'error', status: run.status };
    }
  }
}
