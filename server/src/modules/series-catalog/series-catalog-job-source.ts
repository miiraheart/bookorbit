import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Permission, type JobActionKind, type JobCounts, type JobStatus, type JobSubject } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { SeriesCatalogRunRow } from '../../db/schema';
import { JobChangesService } from '../jobs/job-changes.service';
import type { JobAccess, JobSource, JobViewer, SourceActionResult, SourceCountQuery, SourceListQuery, SourceRow } from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { SeriesCatalogRunsRepository, type CatalogRunPageRow } from './series-catalog-runs.repository';
import { LibraryService } from '../library/library.service';
import { SeriesCatalogRepository } from './series-catalog.repository';

/** A failed run stays in Failed for a week; the series it did not read are read by the next sweep. */
export const SERIES_CATALOG_FAILED_VISIBLE_MS = 7 * 24 * 60 * 60 * 1000;
/** The row standing for every series waiting for a person to pick its provider series. */
export const SERIES_CATALOG_REVIEW_ID = 'review';
export const SERIES_CATALOG_REVIEW_URL = '/jobs/series-to-pick';
const RUN_ID = /^[1-9][0-9]{0,9}$/;

export interface SeriesCatalogJobRow extends SourceRow {
  run: CatalogRunPageRow | null;
}

const BLANK = { kind: null, phase: null, percent: null, position: null, cost: null, requester: null, pausedAt: null, finishedAt: null };

function stateAllows(run: Pick<SeriesCatalogRunRow, 'status' | 'errorCode' | 'dismissedAt'>, action: JobActionKind): boolean {
  switch (action) {
    case 'cancel':
      return run.status === 'queued' || run.status === 'running' || run.status === 'paused';
    case 'resume':
      return run.status === 'paused' && run.errorCode !== 'daily_budget';
    case 'retry':
    case 'dismiss':
      return run.status === 'failed' && run.dismissedAt === null;
    default:
      return false;
  }
}

/**
 * The series catalogue in the Jobs area: each sweep and each series read, and one row counting the
 * series that wait for a person to pick which provider series they are.
 */
@Injectable()
export class SeriesCatalogJobSource implements JobSource<SeriesCatalogJobRow>, OnModuleInit {
  readonly type = 'series-catalog' as const;
  readonly failedWindowMs = SERIES_CATALOG_FAILED_VISIBLE_MS;
  private readonly logger = new Logger(SeriesCatalogJobSource.name);

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly runs: SeriesCatalogRunsRepository,
    private readonly repo: SeriesCatalogRepository,
    private readonly libraries: LibraryService,
    private readonly changes: JobChangesService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** Runs belong to nobody, so they show to whoever manages the providers, as the metadata fetch does. Editors pick a series from its own page. */
  access(user: RequestUser): JobAccess {
    return {
      own: false,
      all:
        user.active &&
        (user.isSuperuser || user.permissions.includes(Permission.ManageMetadataConfig) || user.permissions.includes(Permission.ManageAppSettings)),
    };
  }

  async list(query: SourceListQuery, viewer: JobViewer): Promise<SeriesCatalogJobRow[]> {
    if (query.view === 'needs-you') return query.after === null && query.limit > 0 ? await this.reviewRow(viewer) : [];
    const rows = await this.runs.pageForJobs({ ...query });
    return rows.map((run) => {
      const ended = run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled';
      return {
        nativeId: String(run.id),
        key: run.key,
        run,
        item: {
          ...BLANK,
          kind: run.scope,
          shape: 'job',
          status: run.status as JobStatus,
          reason: run.status === 'paused' || run.status === 'failed' ? run.errorCode : null,
          done: run.done,
          total: run.total > 0 ? run.total : null,
          createdAt: run.createdAt.toISOString(),
          startedAt: run.startedAt?.toISOString() ?? null,
          pausedAt: run.status === 'paused' ? (run.pausedUntil?.toISOString() ?? null) : null,
          finishedAt: ended ? (run.finishedAt?.toISOString() ?? null) : null,
          extra: run.failedCount > 0 || run.needsYouCount > 0 ? { failed: run.failedCount, review: run.needsYouCount } : null,
        },
      };
    });
  }

  async counts(query: SourceCountQuery, viewer: JobViewer): Promise<JobCounts> {
    const [counts, review] = await Promise.all([
      this.runs.countForJobs(query.owner, query.cutoffAt),
      this.mayPick(viewer) ? this.toPick(viewer) : null,
    ]);
    return {
      queue: counts.running + counts.queued + counts.paused,
      needsYou: review && review.count > 0 ? 1 : 0,
      failed: counts.failed,
      running: counts.running,
      queued: counts.queued,
      paused: counts.paused,
    };
  }

  /** A one-series read opens on its series; a sweep and the review row open on the series to pick. */
  describe(rows: SeriesCatalogJobRow[]): Promise<Map<string, JobSubject>> {
    return Promise.resolve(
      new Map(
        rows.map((row) => {
          const seriesId = row.run?.scope === 'series' ? row.run.seriesId : null;
          return [row.nativeId, { label: null, byline: null, image: null, url: seriesId ? `/series/${seriesId}` : SERIES_CATALOG_REVIEW_URL }];
        }),
      ),
    );
  }

  actions(row: SeriesCatalogJobRow): { actions: JobActionKind[]; note: string | null } {
    if (!row.run) return { actions: [], note: null };
    const run = row.run;
    return { actions: (['cancel', 'resume', 'retry', 'dismiss'] as const).filter((action) => stateAllows(run, action)), note: null };
  }

  async act(action: JobActionKind, nativeIds: string[], viewer: JobViewer): Promise<SourceActionResult[]> {
    const ids = [...new Set(nativeIds.filter((id) => RUN_ID.test(id)).map(Number))];
    const rows = new Map((await this.runs.findByIds(ids)).map((row) => [String(row.id), row]));
    const results: SourceActionResult[] = [];
    for (const id of nativeIds) results.push(await this.actOn(action, id, rows.get(id) ?? null, viewer));
    if (results.some((result) => result.outcome === 'done')) this.changes.notify({ type: 'series-catalog', ownerId: null, state: true });
    return results;
  }

  private async actOn(action: JobActionKind, id: string, run: SeriesCatalogRunRow | null, viewer: JobViewer): Promise<SourceActionResult> {
    if (!run || !viewer.access.all) return { id, outcome: 'not-found', status: null };
    if (!stateAllows(run, action)) return { id, outcome: 'skipped', status: run.status as JobStatus };
    const startedAt = Date.now();
    try {
      switch (action) {
        case 'cancel':
          return { id, outcome: (await this.runs.cancel(run.id)) ? 'done' : 'skipped', status: 'cancelled' };
        case 'resume':
          await this.runs.resumeNow(run.id);
          return { id, outcome: 'done', status: 'paused' };
        case 'retry':
          // The same work again: the series it was reading, or a new sweep over whatever is due.
          await this.runs.enqueue(run.scope as 'sweep' | 'series', run.seriesId, run.ownerUserId);
          await this.runs.dismiss(run.id);
          return { id, outcome: 'done', status: 'failed' };
        case 'dismiss':
          await this.runs.dismiss(run.id);
          return { id, outcome: 'done', status: 'failed' };
        default:
          return { id, outcome: 'skipped', status: run.status as JobStatus };
      }
    } catch (error) {
      this.logger.warn(
        `[series_catalog.jobs_action] [fail] runId=${id} action=${action} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - series catalogue job action failed`,
      );
      return { id, outcome: 'error', status: run.status as JobStatus };
    }
  }

  private mayPick(viewer: JobViewer): boolean {
    return viewer.user.isSuperuser || viewer.user.permissions.includes(Permission.LibraryEditMetadata);
  }

  /** Only what the review page will show this person: series in libraries they may edit. */
  private async toPick(viewer: JobViewer): Promise<{ count: number; since: Date | null }> {
    return this.repo.ambiguousCount(await this.libraries.findEditableLibraryIds(viewer.user));
  }

  private async reviewRow(viewer: JobViewer): Promise<SeriesCatalogJobRow[]> {
    if (!this.mayPick(viewer)) return [];
    const { count, since } = await this.toPick(viewer);
    if (count === 0) return [];
    const at = (since ?? new Date()).getTime() * 1000;
    return [
      {
        nativeId: SERIES_CATALOG_REVIEW_ID,
        key: { prefix: [at], suffix: [], id: SERIES_CATALOG_REVIEW_ID },
        run: null,
        item: {
          ...BLANK,
          shape: 'queue',
          status: 'needs-you',
          reason: 'series_ambiguous',
          done: null,
          total: null,
          createdAt: new Date(at / 1000).toISOString(),
          startedAt: null,
          extra: { review: count },
        },
      },
    ];
  }
}
