import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Permission, type DiscoverRefreshStatus, type JobActionKind, type JobCounts, type JobStatus, type JobSubject } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { JobChangesService } from '../jobs/job-changes.service';
import { compareJobPositions, type JobKey } from '../jobs/job-keyset';
import type {
  JobAccess,
  JobOwnerFilter,
  JobSource,
  SourceActionResult,
  SourceCountQuery,
  SourceItem,
  SourceListQuery,
  SourceRow,
} from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { DiscoverRefreshService } from './discover-refresh.service';

export const DISCOVER_REFRESH_FAILED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const NO_COUNTS: JobCounts = { queue: 0, needsYou: 0, failed: 0, running: 0, queued: 0, paused: 0 };

function managesDiscover(user: RequestUser): boolean {
  return user.active && (user.isSuperuser || user.permissions.includes(Permission.ManageMetadataConfig));
}

function coversOwnerless(owner: JobOwnerFilter): boolean {
  return owner === null || owner.ownerless;
}

function micros(iso: string): number {
  return Date.parse(iso) * 1000;
}

/** The last run as one Jobs row, or none before the first run since the server started. */
export function discoverRunRow(status: DiscoverRefreshStatus): (SourceRow & { view: 'queue' | 'ended'; status: JobStatus }) | null {
  if (!status.startedAt) return null;
  const nativeId = String(Date.parse(status.startedAt));
  const jobStatus: JobStatus = status.running ? 'running' : status.stopReason ? 'failed' : 'completed';
  const key: JobKey = status.running
    ? { prefix: [0, 0], suffix: [micros(status.startedAt)], id: nativeId }
    : { prefix: [micros(status.finishedAt ?? status.startedAt)], suffix: [], id: nativeId };
  const item: SourceItem = {
    kind: null,
    shape: 'job',
    status: jobStatus,
    reason: jobStatus === 'failed' ? status.stopReason : null,
    phase: null,
    done: status.feedsOk,
    total: null,
    percent: null,
    position: null,
    requester: null,
    cost: null,
    createdAt: status.startedAt,
    startedAt: status.running ? status.startedAt : null,
    pausedAt: null,
    finishedAt: status.running ? null : (status.finishedAt ?? status.startedAt),
    extra: status.feedsFailed > 0 ? { failed: status.feedsFailed } : null,
  };
  return { nativeId, key, item, view: status.running ? 'queue' : 'ended', status: jobStatus };
}

/**
 * The Discover fill in the Jobs area. It belongs to no account and runs in memory, one at a time,
 * so the only row is the run going on or the last one that ended. Starting it again is the retry,
 * from Discover settings, so no row offers an action.
 */
@Injectable()
export class DiscoverRefreshJobSource implements JobSource, OnModuleInit, OnModuleDestroy {
  readonly type = 'discover-refresh' as const;
  readonly failedWindowMs = DISCOVER_REFRESH_FAILED_WINDOW_MS;

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly changes: JobChangesService,
    private readonly refresh: DiscoverRefreshService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
    this.refresh.onRunChange = () => this.changes.notify({ type: this.type, ownerId: null, state: true });
  }

  onModuleDestroy(): void {
    this.refresh.onRunChange = null;
  }

  access(user: RequestUser): JobAccess {
    return { own: false, all: managesDiscover(user) };
  }

  list(query: SourceListQuery): Promise<SourceRow[]> {
    const row = discoverRunRow(this.refresh.status());
    if (!row || !coversOwnerless(query.owner) || !this.inView(row, query.view, query.cutoffAt)) return Promise.resolve([]);
    const after = query.after;
    if (after && compareJobPositions(query.view, { ...row.key, typeIndex: query.typeIndex }, after) <= 0) return Promise.resolve([]);
    return Promise.resolve([{ nativeId: row.nativeId, key: row.key, item: row.item }]);
  }

  counts(query: SourceCountQuery): Promise<JobCounts> {
    const row = discoverRunRow(this.refresh.status());
    if (!row || !coversOwnerless(query.owner)) return Promise.resolve({ ...NO_COUNTS });
    const running = row.status === 'running' ? 1 : 0;
    const failed = this.inView(row, 'failed', query.cutoffAt) ? 1 : 0;
    return Promise.resolve({ ...NO_COUNTS, queue: running, running, failed });
  }

  describe(rows: SourceRow[]): Promise<Map<string, JobSubject>> {
    return Promise.resolve(new Map(rows.map((row) => [row.nativeId, { label: null, byline: null, url: '/discover', image: null }])));
  }

  actions(): { actions: JobActionKind[]; note: string | null } {
    return { actions: [], note: null };
  }

  act(_action: JobActionKind, nativeIds: string[]): Promise<SourceActionResult[]> {
    const row = discoverRunRow(this.refresh.status());
    return Promise.resolve(
      nativeIds.map((id) =>
        row && row.nativeId === id ? { id, outcome: 'skipped', status: row.status } : { id, outcome: 'not-found', status: null },
      ),
    );
  }

  private inView(row: NonNullable<ReturnType<typeof discoverRunRow>>, view: string, cutoffAt: Date): boolean {
    if (view === 'queue') return row.view === 'queue';
    if (view === 'needs-you' || row.view === 'queue') return false;
    const recentFailure = row.status === 'failed' && Date.parse(row.item.finishedAt ?? '') > cutoffAt.getTime();
    return view === 'failed' ? recentFailure : !recentFailure;
  }
}
