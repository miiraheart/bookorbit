import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { JobView } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { readAlongIndexRuns, type ReadAlongIndexRunRow } from '../../db/schema';
import { afterPosition, keysetOrder, microseconds, type JobKey, type JobPosition, type KeysetColumns } from '../jobs/job-keyset';

type Db = NodePgDatabase<typeof schema>;

export type ReadAlongIndexTrigger = 'boot' | 'schedule' | 'manual';
export type ReadAlongIndexRunPageRow = ReadAlongIndexRunRow & { key: JobKey };

export interface ReadAlongIndexRunPageQuery {
  view: JobView;
  cutoffAt: Date;
  after: JobPosition | null;
  typeIndex: number;
  limit: number;
}

const UNFINISHED = ['queued', 'running'];
const FINISH = sql`${readAlongIndexRuns.finishedAt}`;

/** Runs of the read-along index job: one queued run at most, claimed by one worker at a time. */
@Injectable()
export class ReadAlongIndexRunsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** A new queued run, or the one already queued: asking twice never queues two. */
  async enqueue(trigger: ReadAlongIndexTrigger, requestedBy: number | null): Promise<{ run: ReadAlongIndexRunRow; created: boolean }> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('read_along_index_runs.queue')::bigint)`);
      const [queued] = await tx.select().from(readAlongIndexRuns).where(eq(readAlongIndexRuns.status, 'queued')).limit(1);
      if (queued) return { run: queued, created: false };
      const [run] = await tx.insert(readAlongIndexRuns).values({ trigger, requestedBy }).returning();
      return { run: run!, created: true };
    });
  }

  /** The report of the newest completed run, or null before any run completed. */
  async lastCompletedReport(): Promise<Record<string, unknown> | null> {
    const [row] = await this.db
      .select({ report: readAlongIndexRuns.report })
      .from(readAlongIndexRuns)
      .where(eq(readAlongIndexRuns.status, 'completed'))
      .orderBy(desc(readAlongIndexRuns.finishedAt), desc(readAlongIndexRuns.id))
      .limit(1);
    return row?.report ?? null;
  }

  /** Takes the oldest queued run when no run is running. */
  async claim(): Promise<ReadAlongIndexRunRow | null> {
    const result = await this.db.execute<{ id: number }>(sql`
      UPDATE ${readAlongIndexRuns} SET status = 'running', started_at = now(), heartbeat_at = now()
      WHERE id = (
        SELECT id FROM ${readAlongIndexRuns}
        WHERE status = 'queued' AND NOT EXISTS (SELECT 1 FROM ${readAlongIndexRuns} r WHERE r.status = 'running')
        ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      RETURNING id
    `);
    const id = result.rows[0]?.id;
    return id === undefined ? null : await this.find(Number(id));
  }

  async heartbeat(id: number, report: Record<string, unknown>): Promise<void> {
    await this.db.update(readAlongIndexRuns).set({ heartbeatAt: new Date(), report }).where(eq(readAlongIndexRuns.id, id));
  }

  /** Ends a running run. False when it was no longer running, such as after a sweep. */
  async finish(id: number, status: 'completed' | 'failed', report: Record<string, unknown>, errorCode: string | null): Promise<boolean> {
    const rows = await this.db
      .update(readAlongIndexRuns)
      .set({ status, report, errorCode, finishedAt: new Date() })
      .where(and(eq(readAlongIndexRuns.id, id), eq(readAlongIndexRuns.status, 'running')))
      .returning({ id: readAlongIndexRuns.id });
    return rows.length > 0;
  }

  /** Running runs whose heartbeat stopped: the process died during them. */
  async failStale(heartbeatBefore: Date): Promise<ReadAlongIndexRunRow[]> {
    return this.db
      .update(readAlongIndexRuns)
      .set({ status: 'failed', errorCode: 'interrupted', finishedAt: new Date() })
      .where(
        and(
          eq(readAlongIndexRuns.status, 'running'),
          or(lt(readAlongIndexRuns.heartbeatAt, heartbeatBefore), isNull(readAlongIndexRuns.heartbeatAt)),
        ),
      )
      .returning();
  }

  async cancelQueued(id: number): Promise<ReadAlongIndexRunRow | null> {
    const [row] = await this.db
      .update(readAlongIndexRuns)
      .set({ status: 'cancelled', finishedAt: new Date() })
      .where(and(eq(readAlongIndexRuns.id, id), eq(readAlongIndexRuns.status, 'queued')))
      .returning();
    return row ?? null;
  }

  async dismiss(id: number): Promise<ReadAlongIndexRunRow | null> {
    const [row] = await this.db
      .update(readAlongIndexRuns)
      .set({ dismissedAt: new Date() })
      .where(and(eq(readAlongIndexRuns.id, id), eq(readAlongIndexRuns.status, 'failed'), isNull(readAlongIndexRuns.dismissedAt)))
      .returning();
    return row ?? null;
  }

  async find(id: number): Promise<ReadAlongIndexRunRow | null> {
    const [row] = await this.db.select().from(readAlongIndexRuns).where(eq(readAlongIndexRuns.id, id));
    return row ?? null;
  }

  async findByIds(ids: readonly number[]): Promise<ReadAlongIndexRunRow[]> {
    if (ids.length === 0) return [];
    return this.db
      .select()
      .from(readAlongIndexRuns)
      .where(inArray(readAlongIndexRuns.id, [...ids]));
  }

  async countForJobs(cutoffAt: Date): Promise<{ running: number; queued: number; failed: number }> {
    const [row] = await this.db
      .select({
        running: sql<number>`count(*) filter (where ${readAlongIndexRuns.status} = 'running')`.mapWith(Number),
        queued: sql<number>`count(*) filter (where ${readAlongIndexRuns.status} = 'queued')`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${this.failedShown(cutoffAt)})`.mapWith(Number),
      })
      .from(readAlongIndexRuns)
      .where(inArray(readAlongIndexRuns.status, ['running', 'queued', 'failed']));
    return { running: row?.running ?? 0, queued: row?.queued ?? 0, failed: row?.failed ?? 0 };
  }

  async pageForJobs(query: ReadAlongIndexRunPageQuery): Promise<ReadAlongIndexRunPageRow[]> {
    if (query.view === 'needs-you') return [];
    return query.view === 'queue' ? this.queuePage(query) : this.settledPage(query);
  }

  /** The running run, then the queued one, in the bands every type shares (0 running, 1 queued). */
  private async queuePage(query: ReadAlongIndexRunPageQuery): Promise<ReadAlongIndexRunPageRow[]> {
    const group = sql<number>`case when ${readAlongIndexRuns.status} = 'running' then 0 else 1 end`;
    const at = sql`coalesce(${readAlongIndexRuns.startedAt}, ${readAlongIndexRuns.createdAt})`;
    const columns: KeysetColumns = {
      prefix: [
        { kind: 'number', expr: group },
        { kind: 'number', expr: sql`${readAlongIndexRuns.id}` },
      ],
      suffix: [{ kind: 'time', expr: at }],
      id: { kind: 'number', expr: sql`${readAlongIndexRuns.id}` },
    };
    const rows = await this.db
      .select({ run: readAlongIndexRuns, group: group.mapWith(Number), since: microseconds(at) })
      .from(readAlongIndexRuns)
      .where(
        and(inArray(readAlongIndexRuns.status, UNFINISHED), query.after ? afterPosition(columns, 'queue', query.after, query.typeIndex) : undefined),
      )
      .orderBy(...keysetOrder(columns, 'queue'))
      .limit(query.limit);
    return rows.map(({ run, group: band, since }) => ({ ...run, key: { prefix: [band, run.id], suffix: [since], id: run.id } }));
  }

  /** Failed and History by when the run ended, newest first. */
  private async settledPage(query: ReadAlongIndexRunPageQuery): Promise<ReadAlongIndexRunPageRow[]> {
    const columns: KeysetColumns = {
      prefix: [{ kind: 'time', expr: FINISH }],
      suffix: [],
      id: { kind: 'number', expr: sql`${readAlongIndexRuns.id}` },
    };
    const shown = query.view === 'failed' ? this.failedShown(query.cutoffAt) : this.historyShown(query.cutoffAt);
    const rows = await this.db
      .select({ run: readAlongIndexRuns, finish: microseconds(FINISH) })
      .from(readAlongIndexRuns)
      .where(
        and(
          isNotNull(readAlongIndexRuns.finishedAt),
          shown,
          query.after ? afterPosition(columns, query.view, query.after, query.typeIndex) : undefined,
        ),
      )
      .orderBy(...keysetOrder(columns, query.view))
      .limit(query.limit);
    return rows.map(({ run, finish }) => ({ ...run, key: { prefix: [finish], suffix: [], id: run.id } }));
  }

  private failedShown(cutoffAt: Date): SQL {
    return and(eq(readAlongIndexRuns.status, 'failed'), isNull(readAlongIndexRuns.dismissedAt), sql`${FINISH} > ${cutoffAt}`)!;
  }

  private historyShown(cutoffAt: Date): SQL {
    return and(
      inArray(readAlongIndexRuns.status, ['completed', 'failed', 'cancelled']),
      or(ne(readAlongIndexRuns.status, 'failed'), isNotNull(readAlongIndexRuns.dismissedAt), sql`${FINISH} <= ${cutoffAt}`),
    )!;
  }
}
