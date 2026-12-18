import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, isNull, lt, lte, notInArray, or, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { JobView } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { goodreadsSyncRuns, users, type GoodreadsSyncRun, type GoodreadsSyncRunStatus, type GoodreadsSyncRunTrigger } from '../../db/schema';
import { afterPosition, keysetOrder, microseconds, type JobKey, type JobPosition, type KeysetColumns } from '../jobs/job-keyset';

type Db = NodePgDatabase<typeof schema>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const UNFINISHED: GoodreadsSyncRunStatus[] = ['running', 'paused'];
const ENDED_BADLY: GoodreadsSyncRunStatus[] = ['failed'];
/** Serializes starting and pausing an account's pass, so two requests at once share one pass. */
const RUN_LOCK = 'goodreads_sync_runs.unfinished';

export interface GoodreadsSyncProgress {
  sourcesDone: number;
  sourcesFailed: number;
  itemsRead: number;
}

/** Whose runs a Jobs read covers: one account's, or everyone's (null). Runs always have an owner. */
export type GoodreadsRunOwner = { id: number } | null;

export type GoodreadsRunPageRow = GoodreadsSyncRun & { requesterName: string | null; key: JobKey };

export interface GoodreadsRunPageQuery {
  view: JobView;
  owner: GoodreadsRunOwner;
  cutoffAt: Date;
  after: JobPosition | null;
  typeIndex: number;
  limit: number;
}

@Injectable()
export class GoodreadsSyncRunsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * The account's unfinished pass, or a new running one. A request that finds a pass running is noted
   * on it (`againRequestedAt`): the sources it already read may be stale for this request, so the pass
   * that follows reads them again. A paused pass is resumed by the request.
   */
  async start(userId: number, trigger: GoodreadsSyncRunTrigger, sourcesTotal: number): Promise<{ run: GoodreadsSyncRun; joined: boolean }> {
    return await this.db.transaction(async (tx) => {
      await this.lock(tx, userId);
      const current = await this.unfinished(tx, userId);
      const now = new Date();
      if (current?.status === 'running') {
        const [noted] = await tx.update(goodreadsSyncRuns).set({ againRequestedAt: now }).where(eq(goodreadsSyncRuns.id, current.id)).returning();
        return { run: noted ?? current, joined: true };
      }
      if (current) {
        const [resumed] = await tx
          .update(goodreadsSyncRuns)
          .set({
            status: 'running',
            sourcesTotal,
            sourcesDone: 0,
            sourcesFailed: 0,
            itemsRead: 0,
            retryAt: null,
            pausedAt: null,
            againRequestedAt: null,
            startedAt: now,
            heartbeatAt: now,
          })
          .where(and(eq(goodreadsSyncRuns.id, current.id), eq(goodreadsSyncRuns.status, 'paused')))
          .returning();
        if (resumed) return { run: resumed, joined: false };
      }
      const [created] = await tx
        .insert(goodreadsSyncRuns)
        .values({ userId, trigger, status: 'running', sourcesTotal, startedAt: now, heartbeatAt: now })
        .returning();
      return { run: created!, joined: false };
    });
  }

  async progress(id: number, progress: GoodreadsSyncProgress): Promise<void> {
    await this.db
      .update(goodreadsSyncRuns)
      .set({ ...progress, heartbeatAt: new Date() })
      .where(and(eq(goodreadsSyncRuns.id, id), eq(goodreadsSyncRuns.status, 'running')));
  }

  async heartbeat(id: number): Promise<void> {
    await this.db
      .update(goodreadsSyncRuns)
      .set({ heartbeatAt: new Date() })
      .where(and(eq(goodreadsSyncRuns.id, id), eq(goodreadsSyncRuns.status, 'running')));
  }

  /** Ends a running pass; one already ended (by a cancel, say) keeps its ending. */
  async finish(
    id: number,
    status: 'completed' | 'failed' | 'cancelled',
    errorCode: string | null,
    progress: GoodreadsSyncProgress,
  ): Promise<GoodreadsSyncRun | null> {
    const [row] = await this.db
      .update(goodreadsSyncRuns)
      .set({ status, errorCode, finishedAt: new Date(), retryAt: null, ...progress })
      .where(and(eq(goodreadsSyncRuns.id, id), inArray(goodreadsSyncRuns.status, UNFINISHED)))
      .returning();
    return row ?? null;
  }

  /** A pass that met the shared Goodreads pause waits it out. Null when the run ended meanwhile: a cancel stays final. */
  async pauseRun(id: number, retryAt: Date, progress: GoodreadsSyncProgress): Promise<GoodreadsSyncRun | null> {
    const [row] = await this.db
      .update(goodreadsSyncRuns)
      .set({ status: 'paused', retryAt, pausedAt: new Date(), ...progress })
      .where(and(eq(goodreadsSyncRuns.id, id), eq(goodreadsSyncRuns.status, 'running')))
      .returning();
    return row ?? null;
  }

  /** Paused passes whose wait is over, to be resumed. */
  async duePaused(now: Date): Promise<GoodreadsSyncRun[]> {
    return await this.db
      .select()
      .from(goodreadsSyncRuns)
      .where(and(eq(goodreadsSyncRuns.status, 'paused'), lte(goodreadsSyncRuns.retryAt, now)));
  }

  /** Cancels a run no worker of this process drives: a paused one, or a running one left by a restart. */
  async cancelUnfinished(id: number): Promise<GoodreadsSyncRun | null> {
    const [row] = await this.db
      .update(goodreadsSyncRuns)
      .set({ status: 'cancelled', errorCode: null, finishedAt: new Date(), retryAt: null, againRequestedAt: null })
      .where(and(eq(goodreadsSyncRuns.id, id), inArray(goodreadsSyncRuns.status, UNFINISHED)))
      .returning();
    return row ?? null;
  }

  /** Running runs no live worker owns whose heartbeat is older than the cutoff: the pass died without ending them. */
  async failStale(heartbeatBefore: Date, liveRunIds: readonly number[]): Promise<GoodreadsSyncRun[]> {
    return await this.db
      .update(goodreadsSyncRuns)
      .set({ status: 'failed', errorCode: 'interrupted', finishedAt: new Date() })
      .where(
        and(
          eq(goodreadsSyncRuns.status, 'running'),
          or(lt(goodreadsSyncRuns.heartbeatAt, heartbeatBefore), isNull(goodreadsSyncRuns.heartbeatAt)),
          liveRunIds.length > 0 ? notInArray(goodreadsSyncRuns.id, [...liveRunIds]) : undefined,
        ),
      )
      .returning();
  }

  async findByIds(ids: readonly number[]): Promise<GoodreadsSyncRun[]> {
    if (ids.length === 0) return [];
    return await this.db
      .select()
      .from(goodreadsSyncRuns)
      .where(inArray(goodreadsSyncRuns.id, [...ids]));
  }

  /** The user's newest pass, unfinished or ended, for the Goodreads page. */
  async latest(userId: number): Promise<GoodreadsSyncRun | null> {
    const [row] = await this.db
      .select()
      .from(goodreadsSyncRuns)
      .where(eq(goodreadsSyncRuns.userId, userId))
      .orderBy(desc(goodreadsSyncRuns.id))
      .limit(1);
    return row ?? null;
  }

  async dismiss(id: number): Promise<GoodreadsSyncRun | null> {
    const [row] = await this.db
      .update(goodreadsSyncRuns)
      .set({ dismissedAt: new Date() })
      .where(and(eq(goodreadsSyncRuns.id, id), inArray(goodreadsSyncRuns.status, ENDED_BADLY), isNull(goodreadsSyncRuns.dismissedAt)))
      .returning();
    return row ?? null;
  }

  /** Ended runs older than the cutoff, beyond the newest `keep` of each account: the history stays bounded. */
  async prune(endedBefore: Date, keep: number): Promise<number> {
    const result = await this.db.execute(sql`
      delete from goodreads_sync_runs r
      where r.finished_at < ${endedBefore}
        and r.id not in (
          select id from (
            select id, row_number() over (partition by user_id order by id desc) as place from goodreads_sync_runs
          ) ranked where ranked.place <= ${keep}
        )
    `);
    return (result as unknown as { rowCount?: number }).rowCount ?? 0;
  }

  async countForJobs(owner: GoodreadsRunOwner, cutoffAt: Date): Promise<{ running: number; paused: number; failed: number }> {
    const [row] = await this.db
      .select({
        running: sql<number>`count(*) filter (where ${goodreadsSyncRuns.status} = 'running')`.mapWith(Number),
        paused: sql<number>`count(*) filter (where ${goodreadsSyncRuns.status} = 'paused')`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${this.failedShown(cutoffAt)})`.mapWith(Number),
      })
      .from(goodreadsSyncRuns)
      .where(and(inArray(goodreadsSyncRuns.status, ['running', 'paused', 'failed']), this.owned(owner)));
    return { running: row?.running ?? 0, paused: row?.paused ?? 0, failed: row?.failed ?? 0 };
  }

  async pageForJobs(query: GoodreadsRunPageQuery): Promise<GoodreadsRunPageRow[]> {
    if (query.view === 'needs-you') return [];
    return query.view === 'queue' ? await this.queuePage(query) : await this.settledPage(query);
  }

  /** Running runs first, then the paused ones, in the bands every type shares (0 running, 1 queued, 2 paused). */
  private async queuePage(query: GoodreadsRunPageQuery): Promise<GoodreadsRunPageRow[]> {
    const group = sql<number>`case when ${goodreadsSyncRuns.status} = 'running' then 0 else 2 end`;
    const at = sql`case when ${goodreadsSyncRuns.status} = 'running' then coalesce(${goodreadsSyncRuns.startedAt}, ${goodreadsSyncRuns.createdAt}) else coalesce(${goodreadsSyncRuns.pausedAt}, ${goodreadsSyncRuns.createdAt}) end`;
    const columns: KeysetColumns = {
      prefix: [
        { kind: 'number', expr: group },
        { kind: 'number', expr: sql`0::int` },
      ],
      suffix: [{ kind: 'time', expr: at }],
      id: { kind: 'number', expr: sql`${goodreadsSyncRuns.id}` },
    };
    const rows = await this.db
      .select({ run: goodreadsSyncRuns, requesterName: users.name, group: sql<number>`${group}`.mapWith(Number), at: microseconds(at) })
      .from(goodreadsSyncRuns)
      .leftJoin(users, eq(users.id, goodreadsSyncRuns.userId))
      .where(
        and(
          inArray(goodreadsSyncRuns.status, UNFINISHED),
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
  private async settledPage(query: GoodreadsRunPageQuery): Promise<GoodreadsRunPageRow[]> {
    const columns: KeysetColumns = {
      prefix: [{ kind: 'time', expr: sql`${goodreadsSyncRuns.finishedAt}` }],
      suffix: [],
      id: { kind: 'number', expr: sql`${goodreadsSyncRuns.id}` },
    };
    const shown = query.view === 'failed' ? this.failedShown(query.cutoffAt) : this.historyShown(query.cutoffAt);
    const rows = await this.db
      .select({ run: goodreadsSyncRuns, requesterName: users.name, finish: microseconds(sql`${goodreadsSyncRuns.finishedAt}`) })
      .from(goodreadsSyncRuns)
      .leftJoin(users, eq(users.id, goodreadsSyncRuns.userId))
      .where(
        and(
          isNotNull(goodreadsSyncRuns.finishedAt),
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
      inArray(goodreadsSyncRuns.status, ENDED_BADLY),
      isNull(goodreadsSyncRuns.dismissedAt),
      sql`${goodreadsSyncRuns.finishedAt} > ${cutoffAt}`,
    )!;
  }

  private historyShown(cutoffAt: Date): SQL {
    return or(
      inArray(goodreadsSyncRuns.status, ['completed', 'cancelled']),
      and(inArray(goodreadsSyncRuns.status, ENDED_BADLY), or(isNotNull(goodreadsSyncRuns.dismissedAt), lte(goodreadsSyncRuns.finishedAt, cutoffAt))),
    )!;
  }

  private owned(owner: GoodreadsRunOwner): SQL | undefined {
    return owner === null ? undefined : eq(goodreadsSyncRuns.userId, owner.id);
  }

  private async unfinished(tx: Tx, userId: number): Promise<GoodreadsSyncRun | null> {
    const [row] = await tx
      .select()
      .from(goodreadsSyncRuns)
      .where(and(eq(goodreadsSyncRuns.userId, userId), inArray(goodreadsSyncRuns.status, UNFINISHED)));
    return row ?? null;
  }

  private async lock(tx: Tx, userId: number): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${RUN_LOCK}), ${userId})`);
  }
}
