import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull, isNull, lt, lte, notInArray, or, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { IndexerPluginRunStatus, JobView } from '@bookorbit/types';

import { DB } from '../../../../db';
import * as schema from '../../../../db/schema';
import { requestIndexerPluginRuns as runs, users, type RequestIndexerPluginRun } from '../../../../db/schema';
import { afterPosition, keysetOrder, microseconds, type JobKey, type JobPosition, type KeysetColumns } from '../../../jobs/job-keyset';
import type { JobOwnerFilter } from '../../../jobs/job-source';

type Db = NodePgDatabase<typeof schema>;

const UNFINISHED: IndexerPluginRunStatus[] = ['queued', 'running'];

export type NewPluginRun = Pick<
  typeof runs.$inferInsert,
  'kind' | 'pluginType' | 'directory' | 'label' | 'fromVersion' | 'toVersion' | 'sourceSha256' | 'requestedByUserId'
>;

export type PluginRunEnding = Partial<Pick<RequestIndexerPluginRun, 'fromVersion' | 'toVersion' | 'label' | 'errorCode'>>;

export type PluginRunPageRow = RequestIndexerPluginRun & { requesterName: string | null; key: JobKey };

export interface PluginRunPageQuery {
  view: JobView;
  owner: JobOwnerFilter;
  cutoffAt: Date;
  after: JobPosition | null;
  typeIndex: number;
  limit: number;
}

/** Every move of a plugin run is a guarded update from the state it must be in, so a cancel and a start cannot both win. */
@Injectable()
export class PluginRunsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async enqueue(values: NewPluginRun): Promise<RequestIndexerPluginRun> {
    const [row] = await this.db
      .insert(runs)
      .values({ ...values, status: 'queued' })
      .returning();
    return row!;
  }

  async start(id: number): Promise<RequestIndexerPluginRun | null> {
    const [row] = await this.db
      .update(runs)
      .set({ status: 'running', startedAt: new Date() })
      .where(and(eq(runs.id, id), eq(runs.status, 'queued')))
      .returning();
    return row ?? null;
  }

  async finish(id: number, status: 'completed' | 'failed' | 'cancelled', ending: PluginRunEnding = {}): Promise<RequestIndexerPluginRun | null> {
    const [row] = await this.db
      .update(runs)
      .set({ ...ending, status, finishedAt: new Date() })
      .where(and(eq(runs.id, id), inArray(runs.status, UNFINISHED)))
      .returning();
    return row ?? null;
  }

  async cancelQueued(id: number): Promise<RequestIndexerPluginRun | null> {
    const [row] = await this.db
      .update(runs)
      .set({ status: 'cancelled', finishedAt: new Date() })
      .where(and(eq(runs.id, id), eq(runs.status, 'queued')))
      .returning();
    return row ?? null;
  }

  async dismiss(id: number): Promise<RequestIndexerPluginRun | null> {
    const [row] = await this.db
      .update(runs)
      .set({ dismissedAt: new Date() })
      .where(and(eq(runs.id, id), eq(runs.status, 'failed'), isNull(runs.dismissedAt)))
      .returning();
    return row ?? null;
  }

  /** At boot no run of this process is alive, so every unfinished row was cut off by the restart. */
  async interruptAll(): Promise<RequestIndexerPluginRun[]> {
    return await this.db
      .update(runs)
      .set({ status: 'failed', errorCode: 'interrupted', finishedAt: new Date() })
      .where(inArray(runs.status, UNFINISHED))
      .returning();
  }

  /** Running rows this process is not driving that started before the cutoff: their run died without ending them. */
  async failStale(startedBefore: Date, liveRunIds: readonly number[]): Promise<RequestIndexerPluginRun[]> {
    return await this.db
      .update(runs)
      .set({ status: 'failed', errorCode: 'interrupted', finishedAt: new Date() })
      .where(
        and(
          eq(runs.status, 'running'),
          or(lt(runs.startedAt, startedBefore), isNull(runs.startedAt)),
          liveRunIds.length > 0 ? notInArray(runs.id, [...liveRunIds]) : undefined,
        ),
      )
      .returning();
  }

  async findByIds(ids: readonly number[]): Promise<RequestIndexerPluginRun[]> {
    if (ids.length === 0) return [];
    return await this.db
      .select()
      .from(runs)
      .where(inArray(runs.id, [...ids]));
  }

  async countForJobs(owner: JobOwnerFilter, cutoffAt: Date): Promise<{ running: number; queued: number; failed: number }> {
    const [row] = await this.db
      .select({
        running: sql<number>`count(*) filter (where ${runs.status} = 'running')`.mapWith(Number),
        queued: sql<number>`count(*) filter (where ${runs.status} = 'queued')`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${this.failedShown(cutoffAt)})`.mapWith(Number),
      })
      .from(runs)
      .where(and(inArray(runs.status, ['queued', 'running', 'failed']), this.owned(owner)));
    return { running: row?.running ?? 0, queued: row?.queued ?? 0, failed: row?.failed ?? 0 };
  }

  async pageForJobs(query: PluginRunPageQuery): Promise<PluginRunPageRow[]> {
    if (query.view === 'needs-you') return [];
    return query.view === 'queue' ? await this.queuePage(query) : await this.settledPage(query);
  }

  /** The running run first, then the waiting ones in the order they will run (bands 0 running, 1 queued). */
  private async queuePage(query: PluginRunPageQuery): Promise<PluginRunPageRow[]> {
    const group = sql<number>`case when ${runs.status} = 'running' then 0 else 1 end`;
    const at = sql`case when ${runs.status} = 'running' then coalesce(${runs.startedAt}, ${runs.createdAt}) else ${runs.createdAt} end`;
    const columns: KeysetColumns = {
      prefix: [
        { kind: 'number', expr: group },
        // A cast, not a bare 0: ORDER BY reads a bare integer as a column position.
        { kind: 'number', expr: sql`0::int` },
      ],
      suffix: [{ kind: 'time', expr: at }],
      id: { kind: 'number', expr: sql`${runs.id}` },
    };
    const rows = await this.db
      .select({ run: runs, requesterName: users.name, group: sql<number>`${group}`.mapWith(Number), at: microseconds(at) })
      .from(runs)
      .leftJoin(users, eq(users.id, runs.requestedByUserId))
      .where(
        and(
          inArray(runs.status, UNFINISHED),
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
  private async settledPage(query: PluginRunPageQuery): Promise<PluginRunPageRow[]> {
    const columns: KeysetColumns = {
      prefix: [{ kind: 'time', expr: sql`${runs.finishedAt}` }],
      suffix: [],
      id: { kind: 'number', expr: sql`${runs.id}` },
    };
    const shown = query.view === 'failed' ? this.failedShown(query.cutoffAt) : this.historyShown(query.cutoffAt);
    const rows = await this.db
      .select({ run: runs, requesterName: users.name, finish: microseconds(sql`${runs.finishedAt}`) })
      .from(runs)
      .leftJoin(users, eq(users.id, runs.requestedByUserId))
      .where(
        and(
          isNotNull(runs.finishedAt),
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
    return and(eq(runs.status, 'failed'), isNull(runs.dismissedAt), sql`${runs.finishedAt} > ${cutoffAt}`)!;
  }

  private historyShown(cutoffAt: Date): SQL {
    return or(
      inArray(runs.status, ['completed', 'cancelled']),
      and(eq(runs.status, 'failed'), or(isNotNull(runs.dismissedAt), lte(runs.finishedAt, cutoffAt))),
    )!;
  }

  /** One account's runs, plus the automatic ones nobody asked for when the viewer may see ownerless work. */
  private owned(owner: JobOwnerFilter): SQL | undefined {
    if (owner === null) return undefined;
    const own = eq(runs.requestedByUserId, owner.id);
    return owner.ownerless ? or(own, isNull(runs.requestedByUserId)) : own;
  }
}
