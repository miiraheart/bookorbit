import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { JobView } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { seriesCatalogRuns, users, type SeriesCatalogRunRow } from '../../db/schema';
import type { JobOwnerFilter } from '../jobs/job-source';
import { afterPosition, keysetOrder, microseconds, type JobKey, type JobPosition, type KeysetColumns } from '../jobs/job-keyset';

type Db = NodePgDatabase<typeof schema>;

export type CatalogRunScope = 'sweep' | 'series';
export type CatalogRunPageRow = SeriesCatalogRunRow & { requesterName: string | null; key: JobKey };

export interface CatalogRunPageQuery {
  view: JobView;
  owner: JobOwnerFilter;
  cutoffAt: Date;
  after: JobPosition | null;
  typeIndex: number;
  limit: number;
}

/** Runs of the series catalogue job: queued, claimed, paused on a provider's limit, ended. */
@Injectable()
export class SeriesCatalogRunsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** A queued run for this scope, or the one already waiting: asking twice never makes two. */
  async enqueue(scope: CatalogRunScope, seriesId: number | null, ownerUserId: number | null): Promise<SeriesCatalogRunRow> {
    const [created] = await this.db
      .insert(seriesCatalogRuns)
      .values({ scope, seriesId, ownerUserId, status: 'queued' })
      .onConflictDoNothing()
      .returning();
    if (created) return created;
    const [waiting] = await this.db
      .select()
      .from(seriesCatalogRuns)
      .where(
        and(
          eq(seriesCatalogRuns.scope, scope),
          eq(seriesCatalogRuns.status, 'queued'),
          seriesId === null ? isNull(seriesCatalogRuns.seriesId) : eq(seriesCatalogRuns.seriesId, seriesId),
        ),
      )
      .limit(1);
    return waiting!;
  }

  /** Whether any run is queued, running or paused, so the scheduler adds no second sweep. */
  async hasOpenRun(scope: CatalogRunScope): Promise<boolean> {
    const [row] = await this.db
      .select({ id: seriesCatalogRuns.id })
      .from(seriesCatalogRuns)
      .where(and(eq(seriesCatalogRuns.scope, scope), inArray(seriesCatalogRuns.status, ['queued', 'running', 'paused'])))
      .limit(1);
    return row !== undefined;
  }

  /** Takes the oldest queued run, or a paused one whose pause is over, and marks it running. */
  async claimNext(now: Date): Promise<SeriesCatalogRunRow | null> {
    return await this.db.transaction(async (tx) => {
      const [next] = await tx
        .select({ id: seriesCatalogRuns.id })
        .from(seriesCatalogRuns)
        .where(or(eq(seriesCatalogRuns.status, 'queued'), and(eq(seriesCatalogRuns.status, 'paused'), lte(seriesCatalogRuns.pausedUntil, now))))
        .orderBy(asc(seriesCatalogRuns.createdAt), asc(seriesCatalogRuns.id))
        .limit(1)
        .for('update', { skipLocked: true });
      if (!next) return null;
      const [run] = await tx
        .update(seriesCatalogRuns)
        .set({ status: 'running', startedAt: sql`coalesce(${seriesCatalogRuns.startedAt}, now())`, heartbeatAt: now, pausedUntil: null })
        .where(eq(seriesCatalogRuns.id, next.id))
        .returning();
      return run ?? null;
    });
  }

  async progress(id: number, counts: { done: number; total: number; failed: number; needsYou: number; calls: number }): Promise<void> {
    await this.db
      .update(seriesCatalogRuns)
      .set({
        done: counts.done,
        total: counts.total,
        failedCount: counts.failed,
        needsYouCount: counts.needsYou,
        calls: counts.calls,
        heartbeatAt: new Date(),
      })
      .where(and(eq(seriesCatalogRuns.id, id), eq(seriesCatalogRuns.status, 'running')));
  }

  /** Pauses a running run until the provider lets calls through again; the scheduler resumes it then. */
  async pause(id: number, until: Date, errorCode: string): Promise<void> {
    await this.db
      .update(seriesCatalogRuns)
      .set({ status: 'paused', pausedUntil: until, errorCode })
      .where(and(eq(seriesCatalogRuns.id, id), eq(seriesCatalogRuns.status, 'running')));
  }

  /** Ends a running run. False when it was no longer running (cancelled meanwhile), which then stands. */
  async finish(id: number, status: 'completed' | 'failed', errorCode: string | null): Promise<boolean> {
    const rows = await this.db
      .update(seriesCatalogRuns)
      .set({ status, errorCode, finishedAt: new Date() })
      .where(and(eq(seriesCatalogRuns.id, id), eq(seriesCatalogRuns.status, 'running')))
      .returning({ id: seriesCatalogRuns.id });
    return rows.length > 0;
  }

  async status(id: number): Promise<string | null> {
    const [row] = await this.db.select({ status: seriesCatalogRuns.status }).from(seriesCatalogRuns).where(eq(seriesCatalogRuns.id, id));
    return row?.status ?? null;
  }

  /** Running runs whose heartbeat stopped: the worker died, so the run failed. Paused runs keep no heartbeat and are left alone. */
  async failStale(heartbeatBefore: Date): Promise<SeriesCatalogRunRow[]> {
    return await this.db
      .update(seriesCatalogRuns)
      .set({ status: 'failed', errorCode: 'interrupted', finishedAt: new Date() })
      .where(
        and(eq(seriesCatalogRuns.status, 'running'), or(lt(seriesCatalogRuns.heartbeatAt, heartbeatBefore), isNull(seriesCatalogRuns.heartbeatAt))),
      )
      .returning();
  }

  /** Provider calls the sweep made since the start of this UTC day, for its share of the daily allowance. */
  async sweepCallsSince(dayStart: Date): Promise<number> {
    const [row] = await this.db
      .select({ calls: sql<number>`coalesce(sum(${seriesCatalogRuns.calls}), 0)::int` })
      .from(seriesCatalogRuns)
      .where(and(eq(seriesCatalogRuns.scope, 'sweep'), gte(seriesCatalogRuns.startedAt, dayStart)));
    return Number(row?.calls ?? 0);
  }

  async findByIds(ids: readonly number[]): Promise<SeriesCatalogRunRow[]> {
    if (ids.length === 0) return [];
    return await this.db
      .select()
      .from(seriesCatalogRuns)
      .where(inArray(seriesCatalogRuns.id, [...ids]));
  }

  async cancel(id: number): Promise<SeriesCatalogRunRow | null> {
    const [row] = await this.db
      .update(seriesCatalogRuns)
      .set({ status: 'cancelled', finishedAt: new Date(), pausedUntil: null })
      .where(and(eq(seriesCatalogRuns.id, id), inArray(seriesCatalogRuns.status, ['queued', 'running', 'paused'])))
      .returning();
    return row ?? null;
  }

  /** Ends a pause early, so the next tick takes the run up again. */
  async resumeNow(id: number): Promise<void> {
    await this.db
      .update(seriesCatalogRuns)
      .set({ pausedUntil: new Date() })
      .where(and(eq(seriesCatalogRuns.id, id), eq(seriesCatalogRuns.status, 'paused')));
  }

  async dismiss(id: number): Promise<SeriesCatalogRunRow | null> {
    const [row] = await this.db
      .update(seriesCatalogRuns)
      .set({ dismissedAt: new Date() })
      .where(and(eq(seriesCatalogRuns.id, id), eq(seriesCatalogRuns.status, 'failed'), isNull(seriesCatalogRuns.dismissedAt)))
      .returning();
    return row ?? null;
  }

  async countForJobs(owner: JobOwnerFilter, cutoffAt: Date): Promise<{ running: number; queued: number; paused: number; failed: number }> {
    const [row] = await this.db
      .select({
        running: sql<number>`count(*) filter (where ${seriesCatalogRuns.status} = 'running')`.mapWith(Number),
        queued: sql<number>`count(*) filter (where ${seriesCatalogRuns.status} = 'queued')`.mapWith(Number),
        paused: sql<number>`count(*) filter (where ${seriesCatalogRuns.status} = 'paused')`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${this.failedShown(cutoffAt)})`.mapWith(Number),
      })
      .from(seriesCatalogRuns)
      .where(and(inArray(seriesCatalogRuns.status, ['queued', 'running', 'paused', 'failed']), this.owned(owner)));
    return { running: row?.running ?? 0, queued: row?.queued ?? 0, paused: row?.paused ?? 0, failed: row?.failed ?? 0 };
  }

  async pageForJobs(query: CatalogRunPageQuery): Promise<CatalogRunPageRow[]> {
    if (query.view === 'needs-you') return [];
    return query.view === 'queue' ? await this.queuePage(query) : await this.settledPage(query);
  }

  /** Running first, then queued, then paused, in the bands every type shares (0, 1, 2). */
  private async queuePage(query: CatalogRunPageQuery): Promise<CatalogRunPageRow[]> {
    const group = sql<number>`case ${seriesCatalogRuns.status} when 'running' then 0 when 'queued' then 1 else 2 end`;
    const at = sql`case when ${seriesCatalogRuns.status} = 'running' then coalesce(${seriesCatalogRuns.startedAt}, ${seriesCatalogRuns.createdAt}) else ${seriesCatalogRuns.createdAt} end`;
    const columns: KeysetColumns = {
      prefix: [
        { kind: 'number', expr: group },
        { kind: 'number', expr: sql`0::int` },
      ],
      suffix: [{ kind: 'time', expr: at }],
      id: { kind: 'number', expr: sql`${seriesCatalogRuns.id}` },
    };
    const rows = await this.db
      .select({ run: seriesCatalogRuns, requesterName: users.name, group: sql<number>`${group}`.mapWith(Number), at: microseconds(at) })
      .from(seriesCatalogRuns)
      .leftJoin(users, eq(users.id, seriesCatalogRuns.ownerUserId))
      .where(
        and(
          inArray(seriesCatalogRuns.status, ['queued', 'running', 'paused']),
          this.owned(query.owner),
          query.after ? afterPosition(columns, 'queue', query.after, query.typeIndex) : undefined,
        ),
      )
      .orderBy(...keysetOrder(columns, 'queue'))
      .limit(query.limit);
    return rows.map(({ run, requesterName, group: band, at: since }) => ({
      ...run,
      requesterName,
      key: { prefix: [band, 0], suffix: [since], id: run.id },
    }));
  }

  /** Failed and History by when the run ended, newest first. */
  private async settledPage(query: CatalogRunPageQuery): Promise<CatalogRunPageRow[]> {
    const columns: KeysetColumns = {
      prefix: [{ kind: 'time', expr: sql`${seriesCatalogRuns.finishedAt}` }],
      suffix: [],
      id: { kind: 'number', expr: sql`${seriesCatalogRuns.id}` },
    };
    const shown = query.view === 'failed' ? this.failedShown(query.cutoffAt) : this.historyShown(query.cutoffAt);
    const rows = await this.db
      .select({ run: seriesCatalogRuns, requesterName: users.name, finish: microseconds(sql`${seriesCatalogRuns.finishedAt}`) })
      .from(seriesCatalogRuns)
      .leftJoin(users, eq(users.id, seriesCatalogRuns.ownerUserId))
      .where(
        and(
          isNotNull(seriesCatalogRuns.finishedAt),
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
    return and(eq(seriesCatalogRuns.status, 'failed'), isNull(seriesCatalogRuns.dismissedAt), sql`${seriesCatalogRuns.finishedAt} > ${cutoffAt}`)!;
  }

  private historyShown(cutoffAt: Date): SQL {
    return or(
      inArray(seriesCatalogRuns.status, ['completed', 'cancelled']),
      and(eq(seriesCatalogRuns.status, 'failed'), or(isNotNull(seriesCatalogRuns.dismissedAt), lte(seriesCatalogRuns.finishedAt, cutoffAt))),
    )!;
  }

  /** A sweep belongs to nobody: it shows to anyone who may see ownerless rows. */
  private owned(owner: JobOwnerFilter): SQL | undefined {
    if (owner === null) return undefined;
    return owner.ownerless
      ? or(eq(seriesCatalogRuns.ownerUserId, owner.id), isNull(seriesCatalogRuns.ownerUserId))
      : eq(seriesCatalogRuns.ownerUserId, owner.id);
  }
}
