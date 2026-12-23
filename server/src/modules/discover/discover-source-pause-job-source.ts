import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Permission, type JobActionKind, type JobCounts, type JobSubject } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { JobAccess, JobSource, JobViewer, SourceActionResult, SourceListQuery, SourceRow } from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { DiscoverSourceStopsRepository, type DiscoverStopPageRow } from './discover-source-stops.repository';

/** Where each source's state and its stop show. */
const SETTINGS_URL = '/settings/account/discover';

export interface DiscoverSourcePauseJobRow extends SourceRow {
  stop: DiscoverStopPageRow;
}

function configures(user: RequestUser): boolean {
  return user.active && (user.isSuperuser || user.permissions.includes(Permission.ManageMetadataConfig));
}

/**
 * A Discover source (or the book checks) a site stopped with a bot check or lasting refusals, shown paused until the
 * stop runs out. It belongs to no account and picks up again by itself on the next pass after `until`, so it offers no
 * action: asking a site that just served a bot check again would only make it refuse longer.
 */
@Injectable()
export class DiscoverSourcePauseJobSource implements JobSource<DiscoverSourcePauseJobRow>, OnModuleInit {
  readonly type = 'discover-source-pause' as const;
  readonly failedWindowMs = 0;
  /** Swapped in tests to pin the moment a stop counts as still running. */
  now: () => number = () => Date.now();

  constructor(
    private readonly registry: JobSourceRegistry,
    private readonly repo: DiscoverSourceStopsRepository,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** The same viewers as the Discover refreshes: those who run Discover or the server. */
  access(user: RequestUser): JobAccess {
    return {
      own: false,
      all:
        user.active &&
        (user.isSuperuser || user.permissions.includes(Permission.ManageMetadataConfig) || user.permissions.includes(Permission.ManageAppSettings)),
    };
  }

  /** Only the queue holds stops; one that ran out is gone, and the pass that met it keeps its own row. */
  async list(query: SourceListQuery): Promise<DiscoverSourcePauseJobRow[]> {
    if (query.view !== 'queue') return [];
    const rows = await this.repo.pageActive({ now: new Date(this.now()), after: query.after, typeIndex: query.typeIndex, limit: query.limit });
    return rows.map((stop) => ({
      nativeId: String(stop.id),
      key: stop.key,
      stop,
      item: {
        kind: stop.source,
        shape: 'job',
        status: 'paused',
        reason: stop.code,
        phase: null,
        done: null,
        total: null,
        percent: null,
        position: null,
        requester: null,
        cost: null,
        createdAt: stop.stoppedAt.toISOString(),
        startedAt: null,
        pausedAt: stop.stoppedAt.toISOString(),
        finishedAt: null,
        extra: { resumesAt: stop.until.toISOString() },
      },
    }));
  }

  async counts(): Promise<JobCounts> {
    const paused = await this.repo.countActive(new Date(this.now()));
    return { queue: paused, needsYou: 0, failed: 0, running: 0, queued: 0, paused };
  }

  describe(rows: readonly SourceRow[], viewer: JobViewer): Promise<Map<string, JobSubject>> {
    const url = configures(viewer.user) ? SETTINGS_URL : null;
    return Promise.resolve(new Map(rows.map((row) => [row.nativeId, { label: null, byline: null, image: null, url }])));
  }

  actions(): { actions: JobActionKind[]; note: string | null } {
    return { actions: [], note: 'resumes-itself' };
  }

  act(_action: JobActionKind, nativeIds: string[]): Promise<SourceActionResult[]> {
    return Promise.resolve(nativeIds.map((id) => ({ id, outcome: 'refused', status: null })));
  }
}
