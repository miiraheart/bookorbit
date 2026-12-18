import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Permission, type JobActionKind, type JobCounts, type JobStatus, type JobSubject } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { WordsHealthCheckRow } from '../../db/schema';
import type { JobAccess, JobSource, JobViewer, SourceActionResult, SourceCountQuery, SourceListQuery, SourceRow } from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { WordsHealthRepository, type WordsHealthPageRow } from './words-health.repository';
import { WordsHealthService } from './words-health.service';

/** A failed check stays in Failed for a week; the next daily check runs anyway. */
export const WORDS_HEALTH_FAILED_VISIBLE_MS = 7 * 24 * 60 * 60 * 1000;
const CHECK_ID = /^[1-9][0-9]{0,9}$/;

export interface WordsHealthJobRow extends SourceRow {
  check: WordsHealthPageRow;
}

function failedOpen(check: Pick<WordsHealthCheckRow, 'status' | 'dismissedAt'>): boolean {
  return check.status === 'failed' && check.dismissedAt === null;
}

/**
 * The daily Reverso health check in the Jobs area. Ownerless: it watches the lookups every reader
 * shares, so only those who manage the server see it, and only they retry or dismiss it.
 */
@Injectable()
export class WordsHealthJobSource implements JobSource<WordsHealthJobRow>, OnModuleInit {
  readonly type = 'words-health' as const;
  readonly failedWindowMs = WORDS_HEALTH_FAILED_VISIBLE_MS;
  private readonly logger = new Logger(WordsHealthJobSource.name);

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly checks: WordsHealthRepository,
    private readonly health: WordsHealthService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  access(user: RequestUser): JobAccess {
    return { own: false, all: user.active && (user.isSuperuser || user.permissions.includes(Permission.ManageAppSettings)) };
  }

  async list(query: SourceListQuery): Promise<WordsHealthJobRow[]> {
    const rows = await this.checks.pageForJobs({
      view: query.view,
      cutoffAt: query.cutoffAt,
      after: query.after,
      typeIndex: query.typeIndex,
      limit: query.limit,
    });
    return rows.map((check) => {
      const status: JobStatus = check.status;
      return {
        nativeId: String(check.id),
        key: check.key,
        check,
        item: {
          kind: check.trigger,
          shape: 'job',
          status,
          reason: status === 'failed' ? (check.errorCode ?? 'error') : null,
          phase: null,
          done: null,
          total: null,
          percent: null,
          position: null,
          requester: null,
          cost: null,
          createdAt: check.createdAt.toISOString(),
          startedAt: check.createdAt.toISOString(),
          pausedAt: null,
          finishedAt: status === 'running' ? null : (check.finishedAt?.toISOString() ?? null),
          extra: null,
        },
      };
    });
  }

  async counts(query: SourceCountQuery): Promise<JobCounts> {
    const counts = await this.checks.countForJobs(query.cutoffAt);
    return { queue: counts.running, needsYou: 0, failed: counts.failed, running: counts.running, queued: 0, paused: 0 };
  }

  describe(rows: readonly SourceRow[]): Promise<Map<string, JobSubject>> {
    return Promise.resolve(new Map(rows.map((row) => [row.nativeId, { label: 'Reverso', byline: null, image: null, url: null }])));
  }

  actions(row: WordsHealthJobRow, viewer: JobViewer): { actions: JobActionKind[]; note: string | null } {
    return { actions: viewer.access.all && failedOpen(row.check) ? ['retry', 'dismiss'] : [], note: null };
  }

  async act(action: JobActionKind, nativeIds: string[], viewer: JobViewer): Promise<SourceActionResult[]> {
    const ids = [...new Set(nativeIds.filter((id) => CHECK_ID.test(id)).map(Number))];
    const rows = viewer.access.all
      ? new Map((await this.checks.findByIds(ids)).map((row) => [String(row.id), row]))
      : new Map<string, WordsHealthCheckRow>();
    const results: SourceActionResult[] = [];
    for (const id of nativeIds) results.push(await this.actOn(action, id, rows.get(id) ?? null));
    return results;
  }

  private async actOn(action: JobActionKind, id: string, check: WordsHealthCheckRow | null): Promise<SourceActionResult> {
    const startedAt = Date.now();
    if (!check) return { id, outcome: 'not-found', status: null };
    if ((action !== 'retry' && action !== 'dismiss') || !failedOpen(check)) return { id, outcome: 'skipped', status: check.status };
    try {
      const done = action === 'retry' ? await this.health.retry(check.id) : await this.health.dismiss(check.id);
      return { id, outcome: done ? 'done' : 'skipped', status: check.status };
    } catch (error) {
      this.logger.warn(
        `[words.health_action] [fail] checkId=${id} action=${action} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - Reverso check action failed`,
      );
      return { id, outcome: 'error', status: check.status };
    }
  }
}
