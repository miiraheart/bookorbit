import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { JobView } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { maintenanceRuns, type MaintenanceRun, type MaintenanceRunStatus } from '../../db/schema';
import { afterPosition, keysetOrder, microseconds, type JobKey, type JobPosition, type KeysetColumns } from '../jobs/job-keyset';

type Db = NodePgDatabase<typeof schema>;

const UNFINISHED: MaintenanceRunStatus[] = ['queued', 'running'];

export interface MaintenanceTaskState {
  completed: boolean;
  active: boolean;
  failures: number;
}

export interface MaintenanceWrite {
  done: number;
  total?: number | null;
  failed?: number;
  extra?: Record<string, number> | null;
  checkpoint?: Record<string, unknown> | null;
}

export type MaintenanceRunPageRow = MaintenanceRun & { key: JobKey };

export interface MaintenanceRunPageQuery {
  view: JobView;
  cutoffAt: Date;
  after: JobPosition | null;
  typeIndex: number;
  limit: number;
}

function written(write: MaintenanceWrite) {
  return {
    done: write.done,
    ...(write.total !== undefined ? { total: write.total } : {}),
    ...(write.failed !== undefined ? { failedCount: write.failed } : {}),
    ...(write.extra !== undefined ? { extra: write.extra } : {}),
    ...(write.checkpoint !== undefined ? { checkpoint: write.checkpoint } : {}),
  };
}

@Injectable()
export class MaintenanceRunsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async taskState(taskKey: string, signature: string): Promise<MaintenanceTaskState> {
    const [row] = await this.db
      .select({
        completed: sql<number>`count(*) filter (where ${maintenanceRuns.status} = 'completed')`.mapWith(Number),
        active: sql<number>`count(*) filter (where ${maintenanceRuns.status} in ('queued', 'running'))`.mapWith(Number),
        failures: sql<number>`count(*) filter (where ${maintenanceRuns.status} = 'failed')`.mapWith(Number),
      })
      .from(maintenanceRuns)
      .where(and(eq(maintenanceRuns.taskKey, taskKey), eq(maintenanceRuns.signature, signature)));
    return { completed: (row?.completed ?? 0) > 0, active: (row?.active ?? 0) > 0, failures: row?.failures ?? 0 };
  }

  /** The last attempt that stopped short (failed or cancelled), so a new attempt continues from its place. */
  async lastStopped(taskKey: string, signature: string): Promise<MaintenanceRun | null> {
    const [row] = await this.db
      .select()
      .from(maintenanceRuns)
      .where(
        and(eq(maintenanceRuns.taskKey, taskKey), eq(maintenanceRuns.signature, signature), inArray(maintenanceRuns.status, ['failed', 'cancelled'])),
      )
      .orderBy(sql`${maintenanceRuns.id} desc`)
      .limit(1);
    return row ?? null;
  }

  /** A waiting attempt; none when one is already waiting or running (the partial unique index decides). */
  async queue(run: {
    taskKey: string;
    signature: string;
    notBefore: Date;
    attempt: number;
    checkpoint: Record<string, unknown> | null;
  }): Promise<MaintenanceRun | null> {
    const [row] = await this.db
      .insert(maintenanceRuns)
      .values({ ...run, status: 'queued' })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  /** Records a completion made before this runner existed, so the work is not done twice. */
  async adopt(taskKey: string, signature: string): Promise<MaintenanceRun | null> {
    const now = new Date();
    const [row] = await this.db
      .insert(maintenanceRuns)
      .values({ taskKey, signature, status: 'completed', errorCode: 'adopted', startedAt: now, finishedAt: now })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  /** Takes the next due attempt for this worker; another server taking it at the same time skips it. */
  async claimNext(workerId: string, now: Date): Promise<MaintenanceRun | null> {
    return await this.db.transaction(async (tx) => {
      const [next] = await tx
        .select({ id: maintenanceRuns.id })
        .from(maintenanceRuns)
        .where(and(eq(maintenanceRuns.status, 'queued'), lte(maintenanceRuns.notBefore, now)))
        .orderBy(asc(maintenanceRuns.notBefore), asc(maintenanceRuns.id))
        .limit(1)
        .for('update', { skipLocked: true });
      if (!next) return null;
      const [claimed] = await tx
        .update(maintenanceRuns)
        .set({ status: 'running', workerId, startedAt: now, heartbeatAt: now })
        .where(and(eq(maintenanceRuns.id, next.id), eq(maintenanceRuns.status, 'queued')))
        .returning();
      return claimed ?? null;
    });
  }

  /** Progress and heartbeat; false when the run is no longer this worker's (cancelled, or swept). */
  async report(id: number, workerId: string, write: MaintenanceWrite): Promise<boolean> {
    const rows = await this.db
      .update(maintenanceRuns)
      .set({ ...written(write), heartbeatAt: new Date() })
      .where(this.ownedRunning(id, workerId))
      .returning({ id: maintenanceRuns.id });
    return rows.length > 0;
  }

  async finish(
    id: number,
    workerId: string,
    status: 'completed' | 'failed' | 'cancelled',
    errorCode: string | null,
    write?: MaintenanceWrite,
  ): Promise<MaintenanceRun | null> {
    const [row] = await this.db
      .update(maintenanceRuns)
      .set({ status, errorCode, finishedAt: new Date(), ...(write ? written(write) : {}) })
      .where(this.ownedRunning(id, workerId))
      .returning();
    return row ?? null;
  }

  /** Running attempts whose heartbeat is older than the cutoff: their worker died or hung. */
  async failStale(heartbeatBefore: Date): Promise<MaintenanceRun[]> {
    return await this.db
      .update(maintenanceRuns)
      .set({ status: 'failed', errorCode: 'interrupted', finishedAt: new Date() })
      .where(and(eq(maintenanceRuns.status, 'running'), or(lt(maintenanceRuns.heartbeatAt, heartbeatBefore), isNull(maintenanceRuns.heartbeatAt))))
      .returning();
  }

  /** Ends a waiting or running attempt; a running one's worker sees its next report refused and stops. */
  async cancel(id: number): Promise<MaintenanceRun | null> {
    const [row] = await this.db
      .update(maintenanceRuns)
      .set({ status: 'cancelled', errorCode: null, finishedAt: new Date() })
      .where(and(eq(maintenanceRuns.id, id), inArray(maintenanceRuns.status, UNFINISHED)))
      .returning();
    return row ?? null;
  }

  async dismiss(id: number): Promise<MaintenanceRun | null> {
    const [row] = await this.db
      .update(maintenanceRuns)
      .set({ dismissedAt: new Date() })
      .where(and(eq(maintenanceRuns.id, id), eq(maintenanceRuns.status, 'failed'), isNull(maintenanceRuns.dismissedAt)))
      .returning();
    return row ?? null;
  }

  async findByIds(ids: readonly number[]): Promise<MaintenanceRun[]> {
    if (ids.length === 0) return [];
    return await this.db
      .select()
      .from(maintenanceRuns)
      .where(inArray(maintenanceRuns.id, [...ids]));
  }

  async countForJobs(cutoffAt: Date): Promise<{ running: number; queued: number; failed: number }> {
    const [row] = await this.db
      .select({
        running: sql<number>`count(*) filter (where ${maintenanceRuns.status} = 'running')`.mapWith(Number),
        queued: sql<number>`count(*) filter (where ${maintenanceRuns.status} = 'queued')`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${this.failedShown(cutoffAt)})`.mapWith(Number),
      })
      .from(maintenanceRuns)
      .where(inArray(maintenanceRuns.status, ['running', 'queued', 'failed']));
    return { running: row?.running ?? 0, queued: row?.queued ?? 0, failed: row?.failed ?? 0 };
  }

  async pageForJobs(query: MaintenanceRunPageQuery): Promise<MaintenanceRunPageRow[]> {
    if (query.view === 'needs-you') return [];
    return query.view === 'queue' ? await this.queuePage(query) : await this.settledPage(query);
  }

  /** Running first, then waiting by when they may start, in the bands every type shares (0 running, 1 queued). */
  private async queuePage(query: MaintenanceRunPageQuery): Promise<MaintenanceRunPageRow[]> {
    const group = sql<number>`case when ${maintenanceRuns.status} = 'running' then 0 else 1 end`;
    const at = sql`case when ${maintenanceRuns.status} = 'running' then coalesce(${maintenanceRuns.startedAt}, ${maintenanceRuns.createdAt}) else ${maintenanceRuns.notBefore} end`;
    const columns: KeysetColumns = {
      prefix: [
        { kind: 'number', expr: group },
        // A cast, not a bare 0: Postgres reads a bare integer in ORDER BY as a column position.
        { kind: 'number', expr: sql`0::int` },
      ],
      suffix: [{ kind: 'time', expr: at }],
      id: { kind: 'number', expr: sql`${maintenanceRuns.id}` },
    };
    const rows = await this.db
      .select({ run: maintenanceRuns, group: sql<number>`${group}`.mapWith(Number), at: microseconds(at) })
      .from(maintenanceRuns)
      .where(
        and(inArray(maintenanceRuns.status, UNFINISHED), query.after ? afterPosition(columns, 'queue', query.after, query.typeIndex) : undefined),
      )
      .orderBy(...keysetOrder(columns, 'queue'))
      .limit(query.limit);
    return rows.map(({ run, group: band, at: since }) => ({ ...run, key: { prefix: [band, 0], suffix: [since], id: run.id } }));
  }

  /** Failed and History by when the attempt ended, newest first. */
  private async settledPage(query: MaintenanceRunPageQuery): Promise<MaintenanceRunPageRow[]> {
    const columns: KeysetColumns = {
      prefix: [{ kind: 'time', expr: sql`${maintenanceRuns.finishedAt}` }],
      suffix: [],
      id: { kind: 'number', expr: sql`${maintenanceRuns.id}` },
    };
    const shown = query.view === 'failed' ? this.failedShown(query.cutoffAt) : this.historyShown(query.cutoffAt);
    const rows = await this.db
      .select({ run: maintenanceRuns, finish: microseconds(sql`${maintenanceRuns.finishedAt}`) })
      .from(maintenanceRuns)
      .where(
        and(isNotNull(maintenanceRuns.finishedAt), shown, query.after ? afterPosition(columns, query.view, query.after, query.typeIndex) : undefined),
      )
      .orderBy(...keysetOrder(columns, query.view))
      .limit(query.limit);
    return rows.map(({ run, finish }) => ({ ...run, key: { prefix: [finish], suffix: [], id: run.id } }));
  }

  private failedShown(cutoffAt: Date): SQL {
    return and(eq(maintenanceRuns.status, 'failed'), isNull(maintenanceRuns.dismissedAt), sql`${maintenanceRuns.finishedAt} > ${cutoffAt}`)!;
  }

  private historyShown(cutoffAt: Date): SQL {
    return or(
      inArray(maintenanceRuns.status, ['completed', 'cancelled']),
      and(eq(maintenanceRuns.status, 'failed'), or(isNotNull(maintenanceRuns.dismissedAt), lte(maintenanceRuns.finishedAt, cutoffAt))),
    )!;
  }

  private ownedRunning(id: number, workerId: string): SQL {
    return and(eq(maintenanceRuns.id, id), eq(maintenanceRuns.status, 'running'), eq(maintenanceRuns.workerId, workerId))!;
  }
}
