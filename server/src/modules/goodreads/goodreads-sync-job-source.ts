import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Permission, type JobActionKind, type JobCounts, type JobStatus, type JobSubject, type JobView } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { JobChangesService } from '../jobs/job-changes.service';
import { compareJobPositions, type JobKey } from '../jobs/job-keyset';
import type {
  JobAccess,
  JobOwnerFilter,
  JobSource,
  JobViewer,
  SourceActionResult,
  SourceCountQuery,
  SourceItem,
  SourceListQuery,
  SourceRow,
} from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { GoodreadsRepository, type GoodreadsSyncState } from './goodreads.repository';
import { GoodreadsService } from './goodreads.service';

export const GOODREADS_SYNC_FAILED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** A run that has not reported for this long was cut short: its sources stop reading as under way. */
export const GOODREADS_RUN_STALE_MS = 20 * 60 * 1000;
const NO_COUNTS: JobCounts = { queue: 0, needsYou: 0, failed: 0, running: 0, queued: 0, paused: 0 };
const NATIVE_ID = /^([1-9][0-9]{0,15})\.([A-Za-z0-9_-]{1,40})$/;

export interface GoodreadsSyncJobRow extends SourceRow {
  userId: number;
  sourceName: string;
  view: 'queue' | 'ended';
  status: JobStatus;
}

function micros(iso: string): number {
  return Date.parse(iso) * 1000;
}

/** The sync job's own words for a failure, as a code the page translates. */
export function goodreadsFailureCode(error: string | null): string | null {
  if (!error) return null;
  if (/\b(403|429|503)\b|challenge|captcha|throttl|too many/i.test(error)) return 'blocked';
  if (/timed? ?out|unreachable|connection|network|resolve/i.test(error)) return 'unreachable';
  return null;
}

function latest(a: string | null, b: string | null): string | null {
  if (!a || !b) return a ?? b;
  return a > b ? a : b;
}

/**
 * One row per followed source. Queued: a run is under way or was asked for and this source has not
 * been reached. Running: the sync job is reading it. Otherwise how its last read ended. A source
 * never read and not asked for has no row.
 */
export function goodreadsSyncRows(state: GoodreadsSyncState, now = Date.now()): GoodreadsSyncJobRow[] {
  const run = state.run && now - Date.parse(state.run.beatAt) < GOODREADS_RUN_STALE_MS ? state.run : null;
  const requested = state.syncRequestedAt;
  const pending = requested !== null && (state.lastSyncedAt === null || requested > state.lastSyncedAt);
  // A result counts for the run under way, or for the request still waiting, only when it came after it began.
  const since = run ? run.startedAt : pending ? requested : null;
  const rows: GoodreadsSyncJobRow[] = [];
  for (const source of state.sources) {
    const resultAt = latest(source.lastSyncedAt, source.lastErrorAt);
    const open = since !== null && (resultAt === null || resultAt < since);
    const reading = open && run !== null && source.startedAt !== null && source.startedAt >= run.startedAt;
    const endedAt = source.lastError ? (source.lastErrorAt ?? source.lastSyncedAt ?? source.addedAt) : source.lastSyncedAt;
    if (!open && !endedAt) continue;
    const waiting = open;
    const status: JobStatus = reading ? 'running' : open ? 'queued' : source.lastError ? 'failed' : 'completed';
    const nativeId = `${state.userId}.${source.id}`;
    const key: JobKey = reading
      ? { prefix: [0, 0], suffix: [micros(source.startedAt!)], id: nativeId }
      : open
        ? { prefix: [1, 0], suffix: [micros(since!)], id: nativeId }
        : { prefix: [micros(endedAt!)], suffix: [], id: nativeId };
    const item: SourceItem = {
      kind: null,
      shape: 'job',
      status,
      reason: status === 'failed' ? goodreadsFailureCode(source.lastError) : null,
      phase: null,
      done: status === 'completed' ? (state.counts[source.id] ?? 0) : null,
      total: null,
      percent: null,
      position: null,
      requester: { id: state.userId, name: state.userName },
      cost: null,
      createdAt: waiting ? since! : endedAt!,
      startedAt: reading ? source.startedAt : null,
      pausedAt: null,
      finishedAt: waiting ? null : endedAt!,
      extra: null,
    };
    rows.push({ nativeId, key, item, userId: state.userId, sourceName: source.name, view: waiting ? 'queue' : 'ended', status });
  }
  return rows;
}

/**
 * The Goodreads shelf sync in the Jobs area. The reading itself is done by the sync job outside the
 * server, which reports each source through the snapshot route, so a row is that source's latest
 * state: queued, running, completed or failed. Retrying a failed row is the page's own "Sync now".
 */
@Injectable()
export class GoodreadsSyncJobSource implements JobSource<GoodreadsSyncJobRow>, OnModuleInit, OnModuleDestroy {
  readonly type = 'goodreads-sync' as const;
  readonly failedWindowMs = GOODREADS_SYNC_FAILED_WINDOW_MS;

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly changes: JobChangesService,
    private readonly repo: GoodreadsRepository,
    private readonly goodreads: GoodreadsService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
    this.goodreads.onSyncChange = (userId) => this.changes.notify({ type: this.type, ownerId: userId, state: true });
  }

  onModuleDestroy(): void {
    this.goodreads.onSyncChange = null;
  }

  access(user: RequestUser): JobAccess {
    return { own: user.active, all: user.active && (user.isSuperuser || user.permissions.includes(Permission.ManageAppSettings)) };
  }

  async list(query: SourceListQuery): Promise<GoodreadsSyncJobRow[]> {
    const rows = (await this.rows(query.owner)).filter((row) => this.inView(row, query.view, query.cutoffAt));
    const position = (row: GoodreadsSyncJobRow) => ({ ...row.key, typeIndex: query.typeIndex });
    const after = query.after;
    return rows
      .filter((row) => !after || compareJobPositions(query.view, position(row), after) > 0)
      .sort((a, b) => compareJobPositions(query.view, position(a), position(b)))
      .slice(0, query.limit);
  }

  async counts(query: SourceCountQuery): Promise<JobCounts> {
    const rows = await this.rows(query.owner);
    const running = rows.filter((row) => row.status === 'running').length;
    const queued = rows.filter((row) => row.status === 'queued').length;
    const failed = rows.filter((row) => this.inView(row, 'failed', query.cutoffAt)).length;
    return { ...NO_COUNTS, queue: running + queued, running, queued, failed };
  }

  describe(rows: GoodreadsSyncJobRow[]): Promise<Map<string, JobSubject>> {
    return Promise.resolve(new Map(rows.map((row) => [row.nativeId, { label: row.sourceName, byline: null, url: '/goodreads', image: null }])));
  }

  actions(row: GoodreadsSyncJobRow): { actions: JobActionKind[]; note: string | null } {
    return { actions: row.status === 'failed' ? ['retry'] : [], note: null };
  }

  async act(action: JobActionKind, nativeIds: string[], viewer: JobViewer): Promise<SourceActionResult[]> {
    const asked = new Set<number>();
    const results: SourceActionResult[] = [];
    for (const id of nativeIds) {
      const match = NATIVE_ID.exec(id);
      const userId = match ? Number(match[1]) : null;
      // Another account's sync reads the same as a missing one to a viewer who does not manage the server.
      const row =
        userId !== null && (viewer.access.all || userId === viewer.user.id)
          ? (await this.rows({ id: userId, ownerless: false })).find((entry) => entry.nativeId === id)
          : undefined;
      if (!row) results.push({ id, outcome: 'not-found', status: null });
      else if (action !== 'retry' || row.status !== 'failed') results.push({ id, outcome: 'refused', status: row.status });
      else {
        if (!asked.has(row.userId)) await this.goodreads.requestSync(row.userId);
        asked.add(row.userId);
        results.push({ id, outcome: 'done', status: 'queued' });
      }
    }
    return results;
  }

  private async rows(owner: JobOwnerFilter): Promise<GoodreadsSyncJobRow[]> {
    return (await this.repo.findSyncStates(owner === null ? null : owner.id)).flatMap(goodreadsSyncRows);
  }

  private inView(row: GoodreadsSyncJobRow, view: JobView, cutoffAt: Date): boolean {
    if (view === 'queue') return row.view === 'queue';
    if (view === 'needs-you' || row.view === 'queue') return false;
    const recentFailure = row.status === 'failed' && Date.parse(row.item.finishedAt ?? '') > cutoffAt.getTime();
    return view === 'failed' ? recentFailure : !recentFailure;
  }
}
