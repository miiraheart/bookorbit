import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { READ_ALONG_STATES_REFRESH_RETENTION, type JobView, type ReadAlongStatesRefreshTrigger } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { readAlongStateRefreshes } from '../../db/schema';
import type { JobKey, JobPosition, KeysetColumns } from '../jobs/job-keyset';
import { afterPosition, keysetOrder, microseconds } from '../jobs/job-keyset';

type Db = NodePgDatabase<typeof schema>;

export type StateRefreshRow = typeof readAlongStateRefreshes.$inferSelect;
export type StateRefreshPageRow = StateRefreshRow & { key: JobKey };

const r = readAlongStateRefreshes;

export interface StateRefreshPageQuery {
  view: JobView;
  cutoffAt: Date;
  after: JobPosition | null;
  typeIndex: number;
  limit: number;
}

export interface StateRefreshOutcome {
  pairs: number;
  suggestions: number;
  built: number;
}

/** Refreshes of the read-along states as rows: one waits at most, one runs, the ended ones are kept for a while. */
@Injectable()
export class ReadAlongStateRefreshesRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** A refresh asked for while one runs waits as the one queued row; asking again changes nothing. */
  async enqueue(trigger: ReadAlongStatesRefreshTrigger): Promise<boolean> {
    const rows = await this.db.insert(r).values({ status: 'queued', trigger }).onConflictDoNothing().returning({ id: r.id });
    return rows.length > 0;
  }

  /** The waiting refresh, else a new one, as the one now running. */
  async start(trigger: ReadAlongStatesRefreshTrigger): Promise<StateRefreshRow> {
    return this.db.transaction(async (tx) => {
      const [queued] = await tx
        .select({ id: r.id })
        .from(r)
        .where(eq(r.status, 'queued'))
        .orderBy(r.createdAt)
        .limit(1)
        .for('update', { skipLocked: true });
      if (queued) {
        const [claimed] = await tx.update(r).set({ status: 'running', startedAt: new Date() }).where(eq(r.id, queued.id)).returning();
        return claimed!;
      }
      const [created] = await tx.insert(r).values({ status: 'running', trigger, startedAt: new Date() }).returning();
      return created!;
    });
  }

  async complete(id: number, outcome: StateRefreshOutcome): Promise<void> {
    await this.db
      .update(r)
      .set({ status: 'completed', ...outcome, finishedAt: new Date() })
      .where(and(eq(r.id, id), eq(r.status, 'running')));
  }

  async fail(id: number, errorCode: string, error: string): Promise<void> {
    await this.db
      .update(r)
      .set({ status: 'failed', errorCode, error: error.slice(0, 500), finishedAt: new Date() })
      .where(and(eq(r.id, id), eq(r.status, 'running')));
  }

  /** A refresh still running that started before `before` died, with the last server or before its end was written. Returns how many. */
  async failInterrupted(before: Date): Promise<number> {
    const rows = await this.db
      .update(r)
      .set({ status: 'failed', errorCode: 'interrupted', finishedAt: new Date() })
      .where(and(eq(r.status, 'running'), lt(r.startedAt, before)))
      .returning({ id: r.id });
    return rows.length;
  }

  /** Takes a failed refresh out of the Failed list once a person retried it. Null when it is not one. */
  async dismissFailed(id: number): Promise<StateRefreshRow | null> {
    const [row] = await this.db
      .update(r)
      .set({ dismissedAt: new Date() })
      .where(and(eq(r.id, id), eq(r.status, 'failed'), sql`${r.dismissedAt} is null`))
      .returning();
    return row ?? null;
  }

  /** Ended refreshes past their keep time, as `READ_ALONG_STATES_REFRESH_RETENTION` sets it. */
  async prune(now: Date): Promise<number> {
    const rows = await this.db
      .delete(r)
      .where(
        or(
          and(eq(r.status, 'completed'), lt(r.finishedAt, new Date(now.getTime() - READ_ALONG_STATES_REFRESH_RETENTION.completedMs))),
          and(eq(r.status, 'failed'), lt(r.finishedAt, new Date(now.getTime() - READ_ALONG_STATES_REFRESH_RETENTION.failedMs))),
        ),
      )
      .returning({ id: r.id });
    return rows.length;
  }

  findByIds(ids: number[]): Promise<StateRefreshRow[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.db.select().from(r).where(inArray(r.id, ids));
  }

  async pageForJobs(query: StateRefreshPageQuery): Promise<StateRefreshPageRow[]> {
    if (query.view === 'needs-you') return [];
    return query.view === 'queue' ? this.queuePage(query) : this.endedPage(query);
  }

  async countForJobs(cutoffAt: Date): Promise<{ running: number; queued: number; failed: number }> {
    const failed = this.failedShown(cutoffAt);
    const [row] = await this.db
      .select({
        running: sql<number>`count(*) filter (where ${r.status} = 'running')`.mapWith(Number),
        queued: sql<number>`count(*) filter (where ${r.status} = 'queued')`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${failed})`.mapWith(Number),
      })
      .from(r)
      .where(or(inArray(r.status, ['queued', 'running']), failed));
    return { running: row?.running ?? 0, queued: row?.queued ?? 0, failed: row?.failed ?? 0 };
  }

  private async queuePage(query: StateRefreshPageQuery): Promise<StateRefreshPageRow[]> {
    const group = sql<number>`case when ${r.status} = 'running' then 0 else 1 end`;
    const at = microseconds(sql`${r.createdAt}`);
    const columns: KeysetColumns = {
      prefix: [
        { kind: 'number', expr: group },
        { kind: 'number', expr: sql`(0)::int` },
      ],
      suffix: [{ kind: 'number', expr: at }],
      id: { kind: 'number', expr: sql`${r.id}` },
    };
    const rows = await this.db
      .select({ row: r, band: sql<number>`${group}`.mapWith(Number), at })
      .from(r)
      .where(and(inArray(r.status, ['queued', 'running']), query.after ? afterPosition(columns, 'queue', query.after, query.typeIndex) : undefined))
      .orderBy(...keysetOrder(columns, 'queue'))
      .limit(query.limit);
    return rows.map(({ row, band, at: since }) => ({ ...row, key: { prefix: [band, 0], suffix: [since], id: row.id } }));
  }

  private async endedPage(query: StateRefreshPageQuery): Promise<StateRefreshPageRow[]> {
    const finish = sql`coalesce(${r.finishedAt}, ${r.createdAt})`;
    const columns: KeysetColumns = { prefix: [{ kind: 'time', expr: finish }], suffix: [], id: { kind: 'number', expr: sql`${r.id}` } };
    const rows = await this.db
      .select({ row: r, finish: microseconds(finish) })
      .from(r)
      .where(
        and(
          query.view === 'failed' ? this.failedShown(query.cutoffAt) : this.historyShown(query.cutoffAt),
          query.after ? afterPosition(columns, query.view, query.after, query.typeIndex) : undefined,
        ),
      )
      .orderBy(...keysetOrder(columns, query.view))
      .limit(query.limit);
    return rows.map(({ row, finish: at }) => ({ ...row, key: { prefix: [at], suffix: [], id: row.id } }));
  }

  private failedShown(cutoffAt: Date): SQL {
    return and(eq(r.status, 'failed'), sql`${r.dismissedAt} is null`, sql`${r.finishedAt} > ${cutoffAt}`)!;
  }

  private historyShown(cutoffAt: Date): SQL {
    return or(eq(r.status, 'completed'), and(eq(r.status, 'failed'), or(sql`${r.finishedAt} <= ${cutoffAt}`, sql`${r.dismissedAt} is not null`)))!;
  }
}
