import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, isNull, lt, lte, notInArray, or, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { DiscoverSourceKey, JobView } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { discoverRefreshRuns, users, type DiscoverRefreshRun, type DiscoverRefreshRunKind } from '../../db/schema';
import { afterPosition, keysetOrder, microseconds, type JobKey, type JobPosition, type KeysetColumns } from '../jobs/job-keyset';

type Db = NodePgDatabase<typeof schema>;

export interface DiscoverRunCounts {
  requests: number;
  feedsOk: number;
  feedsFailed: number;
  feedsPlanned: number;
  currentSource: DiscoverSourceKey | null;
  doneSources: DiscoverSourceKey[];
}

/** Whose runs a Jobs read covers: one admin's plus, when allowed, the scheduled (ownerless) ones; null for all. */
export type DiscoverRunOwner = { id: number; ownerless: boolean } | null;

export type DiscoverRunPageRow = DiscoverRefreshRun & { requesterName: string | null; key: JobKey };

export interface DiscoverRunPageQuery {
  view: JobView;
  owner: DiscoverRunOwner;
  cutoffAt: Date;
  after: JobPosition | null;
  typeIndex: number;
  limit: number;
}

@Injectable()
export class DiscoverRefreshRunsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async start(kind: DiscoverRefreshRunKind, requestedBy: number | null): Promise<DiscoverRefreshRun> {
    const [row] = await this.db
      .insert(discoverRefreshRuns)
      .values({ kind, requestedBy, scheduled: requestedBy === null, status: 'running' })
      .returning();
    return row!;
  }

  async progress(id: number, counts: DiscoverRunCounts): Promise<void> {
    await this.db
      .update(discoverRefreshRuns)
      .set({ ...counts, heartbeatAt: new Date() })
      .where(and(eq(discoverRefreshRuns.id, id), eq(discoverRefreshRuns.status, 'running')));
  }

  /** The newest pass, running or ended, for the Discover page and Settings. */
  async latest(): Promise<DiscoverRefreshRun | null> {
    const [row] = await this.db.select().from(discoverRefreshRuns).orderBy(desc(discoverRefreshRuns.id)).limit(1);
    return row ?? null;
  }

  /** Ends a running run with its counts; one already ended (failed by the sweep, say) keeps its ending. */
  async finish(
    id: number,
    status: 'completed' | 'failed',
    counts: DiscoverRunCounts,
    failure: { code: string; error: string } | null = null,
  ): Promise<DiscoverRefreshRun | null> {
    const [row] = await this.db
      .update(discoverRefreshRuns)
      .set({ status, ...counts, errorCode: failure?.code ?? null, error: failure?.error ?? null, finishedAt: new Date() })
      .where(and(eq(discoverRefreshRuns.id, id), eq(discoverRefreshRuns.status, 'running')))
      .returning();
    return row ?? null;
  }

  /** Running runs no live pass owns whose heartbeat is older than the cutoff: the pass died without ending them. */
  async failStale(heartbeatBefore: Date, liveRunIds: readonly number[]): Promise<DiscoverRefreshRun[]> {
    return await this.db
      .update(discoverRefreshRuns)
      .set({ status: 'failed', errorCode: 'interrupted', finishedAt: new Date() })
      .where(
        and(
          eq(discoverRefreshRuns.status, 'running'),
          lt(discoverRefreshRuns.heartbeatAt, heartbeatBefore),
          liveRunIds.length > 0 ? notInArray(discoverRefreshRuns.id, [...liveRunIds]) : undefined,
        ),
      )
      .returning();
  }

  async findByIds(ids: readonly number[]): Promise<DiscoverRefreshRun[]> {
    if (ids.length === 0) return [];
    return await this.db
      .select()
      .from(discoverRefreshRuns)
      .where(inArray(discoverRefreshRuns.id, [...ids]));
  }

  async dismiss(id: number): Promise<DiscoverRefreshRun | null> {
    const [row] = await this.db
      .update(discoverRefreshRuns)
      .set({ dismissedAt: new Date() })
      .where(and(eq(discoverRefreshRuns.id, id), eq(discoverRefreshRuns.status, 'failed'), isNull(discoverRefreshRuns.dismissedAt)))
      .returning();
    return row ?? null;
  }

  async countForJobs(owner: DiscoverRunOwner, cutoffAt: Date): Promise<{ running: number; failed: number }> {
    const [row] = await this.db
      .select({
        running: sql<number>`count(*) filter (where ${discoverRefreshRuns.status} = 'running')`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${this.failedShown(cutoffAt)})`.mapWith(Number),
      })
      .from(discoverRefreshRuns)
      .where(and(inArray(discoverRefreshRuns.status, ['running', 'failed']), this.owned(owner)));
    return { running: row?.running ?? 0, failed: row?.failed ?? 0 };
  }

  async pageForJobs(query: DiscoverRunPageQuery): Promise<DiscoverRunPageRow[]> {
    if (query.view === 'needs-you') return [];
    return query.view === 'queue' ? await this.queuePage(query) : await this.settledPage(query);
  }

  /** Running passes, in the band every type shares for running work (0), oldest first. */
  private async queuePage(query: DiscoverRunPageQuery): Promise<DiscoverRunPageRow[]> {
    const columns: KeysetColumns = {
      // A cast, not a bare 0: ORDER BY reads a bare integer as a column position.
      prefix: [
        { kind: 'number', expr: sql`0::int` },
        { kind: 'number', expr: sql`0::int` },
      ],
      suffix: [{ kind: 'time', expr: sql`${discoverRefreshRuns.startedAt}` }],
      id: { kind: 'number', expr: sql`${discoverRefreshRuns.id}` },
    };
    const rows = await this.db
      .select({ run: discoverRefreshRuns, requesterName: users.name, at: microseconds(sql`${discoverRefreshRuns.startedAt}`) })
      .from(discoverRefreshRuns)
      .leftJoin(users, eq(users.id, discoverRefreshRuns.requestedBy))
      .where(
        and(
          eq(discoverRefreshRuns.status, 'running'),
          this.owned(query.owner),
          query.after ? afterPosition(columns, 'queue', query.after, query.typeIndex) : undefined,
        ),
      )
      .orderBy(...keysetOrder(columns, 'queue'))
      .limit(query.limit);
    return rows.map(({ run, requesterName, at }) => ({ ...run, requesterName, key: { prefix: [0, 0], suffix: [at], id: run.id } }));
  }

  /** Failed and History by when the run ended, newest first. */
  private async settledPage(query: DiscoverRunPageQuery): Promise<DiscoverRunPageRow[]> {
    const columns: KeysetColumns = {
      prefix: [{ kind: 'time', expr: sql`${discoverRefreshRuns.finishedAt}` }],
      suffix: [],
      id: { kind: 'number', expr: sql`${discoverRefreshRuns.id}` },
    };
    const shown = query.view === 'failed' ? this.failedShown(query.cutoffAt) : this.historyShown(query.cutoffAt);
    const rows = await this.db
      .select({ run: discoverRefreshRuns, requesterName: users.name, finish: microseconds(sql`${discoverRefreshRuns.finishedAt}`) })
      .from(discoverRefreshRuns)
      .leftJoin(users, eq(users.id, discoverRefreshRuns.requestedBy))
      .where(
        and(
          isNotNull(discoverRefreshRuns.finishedAt),
          shown,
          this.owned(query.owner),
          query.after ? afterPosition(columns, query.view, query.after, query.typeIndex) : undefined,
        ),
      )
      .orderBy(...keysetOrder(columns, query.view))
      .limit(query.limit);
    return rows.map(({ run, requesterName, finish }) => ({ ...run, requesterName, key: { prefix: [finish], suffix: [], id: run.id } }));
  }

  private failedShown(cutoffAt: Date): SQL {
    return and(
      eq(discoverRefreshRuns.status, 'failed'),
      isNull(discoverRefreshRuns.dismissedAt),
      sql`${discoverRefreshRuns.finishedAt} > ${cutoffAt}`,
    )!;
  }

  private historyShown(cutoffAt: Date): SQL {
    return or(
      eq(discoverRefreshRuns.status, 'completed'),
      and(eq(discoverRefreshRuns.status, 'failed'), or(isNotNull(discoverRefreshRuns.dismissedAt), lte(discoverRefreshRuns.finishedAt, cutoffAt))),
    )!;
  }

  private owned(owner: DiscoverRunOwner): SQL | undefined {
    if (owner === null) return undefined;
    return owner.ownerless
      ? or(eq(discoverRefreshRuns.requestedBy, owner.id), eq(discoverRefreshRuns.scheduled, true))
      : eq(discoverRefreshRuns.requestedBy, owner.id);
  }
}
