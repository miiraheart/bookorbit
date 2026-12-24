import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull, isNull, lt, lte, notInArray, or, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { JobView } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  storygraphServerBlock,
  storygraphSyncRuns,
  users,
  type StorygraphServerBlockRow,
  type StorygraphSyncRun,
  type StorygraphSyncRunStatus,
  type StorygraphSyncRunTrigger,
} from '../../db/schema';
import { afterPosition, keysetOrder, microseconds, type JobKey, type JobPosition, type KeysetColumns } from '../jobs/job-keyset';

type Db = NodePgDatabase<typeof schema>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const UNFINISHED: StorygraphSyncRunStatus[] = ['running', 'paused'];
const ENDED_BADLY: StorygraphSyncRunStatus[] = ['failed'];
/** Serializes starting and pausing an account's run, so two requests at once share one run. */
const RUN_LOCK = 'storygraph_sync_runs.unfinished';

export interface StorygraphSyncCounts {
  synced: number;
  skipped: number;
  failed: number;
}

/** Whose runs a Jobs read covers: one account's, or everyone's (null). Runs always have an owner. */
export type StorygraphRunOwner = { id: number } | null;

export type StorygraphRunPageRow = StorygraphSyncRun & { requesterName: string | null; key: JobKey };

export interface StorygraphRunPageQuery {
  view: JobView;
  owner: StorygraphRunOwner;
  cutoffAt: Date;
  after: JobPosition | null;
  typeIndex: number;
  limit: number;
}

function countColumns(counts: StorygraphSyncCounts) {
  return {
    syncedBooks: counts.synced,
    skippedBooks: counts.skipped,
    failedBooks: counts.failed,
    processedBooks: counts.synced + counts.skipped + counts.failed,
  };
}

@Injectable()
export class StorygraphSyncRunsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * The account's unfinished run, resumed if a bot check paused it, or a new running one. `joined` is
   * true when a run was already going. A retry whose paused run ended meanwhile (cancelled from the
   * Jobs page, say) gets no run: the end stands.
   */
  async start(userId: number, trigger: StorygraphSyncRunTrigger, totalBooks: number): Promise<{ run: StorygraphSyncRun | null; joined: boolean }> {
    return await this.db.transaction(async (tx) => {
      await this.lock(tx, userId);
      const current = await this.unfinished(tx, userId);
      if (current?.status === 'running') return { run: current, joined: true };
      const now = new Date();
      if (current) {
        const [resumed] = await tx
          .update(storygraphSyncRuns)
          .set({
            status: 'running',
            totalBooks,
            ...countColumns({ synced: 0, skipped: 0, failed: 0 }),
            retryAt: null,
            pausedAt: null,
            startedAt: now,
            heartbeatAt: now,
          })
          .where(and(eq(storygraphSyncRuns.id, current.id), eq(storygraphSyncRuns.status, 'paused')))
          .returning();
        if (resumed) return { run: resumed, joined: false };
      }
      // A retry only resumes a paused run; one that ended before the retry read it (cancelled on the Jobs page) stays ended.
      if (trigger === 'retry') return { run: null, joined: false };
      const [created] = await tx
        .insert(storygraphSyncRuns)
        .values({ userId, trigger, status: 'running', totalBooks, startedAt: now, heartbeatAt: now })
        .returning();
      return { run: created!, joined: false };
    });
  }

  async progress(id: number, counts: StorygraphSyncCounts): Promise<void> {
    await this.db
      .update(storygraphSyncRuns)
      .set({ ...countColumns(counts), heartbeatAt: new Date() })
      .where(and(eq(storygraphSyncRuns.id, id), eq(storygraphSyncRuns.status, 'running')));
  }

  /** Ends an unfinished run with its last counts; one already ended (by a cancel, say) keeps its ending. */
  async finish(
    id: number,
    status: 'completed' | 'failed' | 'cancelled',
    errorCode: string | null = null,
    counts?: StorygraphSyncCounts,
  ): Promise<StorygraphSyncRun | null> {
    const [row] = await this.db
      .update(storygraphSyncRuns)
      .set({ status, errorCode, finishedAt: new Date(), retryAt: null, ...(counts ? countColumns(counts) : {}) })
      .where(and(eq(storygraphSyncRuns.id, id), inArray(storygraphSyncRuns.status, UNFINISHED)))
      .returning();
    return row ?? null;
  }

  /** A pass that met the bot check waits it out. Null when the run ended meanwhile: a cancel stays final. */
  async pauseRun(id: number, retryAt: Date, counts: StorygraphSyncCounts): Promise<StorygraphSyncRun | null> {
    const [row] = await this.db
      .update(storygraphSyncRuns)
      .set({ status: 'paused', retryAt, pausedAt: new Date(), ...countColumns(counts) })
      .where(and(eq(storygraphSyncRuns.id, id), eq(storygraphSyncRuns.status, 'running')))
      .returning();
    return row ?? null;
  }

  /**
   * A change the bot check held back while no pass runs: the account's unfinished run (left by a crash,
   * or already paused) waits out the pause, or a new paused run stands for the change.
   */
  async pause(userId: number, retryAt: Date): Promise<StorygraphSyncRun> {
    return await this.db.transaction(async (tx) => {
      await this.lock(tx, userId);
      const current = await this.unfinished(tx, userId);
      const now = new Date();
      if (current) {
        const [paused] = await tx
          .update(storygraphSyncRuns)
          .set({ status: 'paused', retryAt, pausedAt: current.status === 'paused' ? current.pausedAt : now })
          .where(and(eq(storygraphSyncRuns.id, current.id), inArray(storygraphSyncRuns.status, UNFINISHED)))
          .returning();
        if (paused) return paused;
      }
      const [created] = await tx.insert(storygraphSyncRuns).values({ userId, trigger: 'auto', status: 'paused', retryAt, pausedAt: now }).returning();
      return created!;
    });
  }

  async pausedRuns(): Promise<Array<{ id: number; userId: number }>> {
    return await this.db
      .select({ id: storygraphSyncRuns.id, userId: storygraphSyncRuns.userId })
      .from(storygraphSyncRuns)
      .where(eq(storygraphSyncRuns.status, 'paused'));
  }

  /** Cancels this paused run, never another the account opened since it was listed. */
  async cancelPaused(id: number, errorCode: string): Promise<StorygraphSyncRun | null> {
    const [row] = await this.db
      .update(storygraphSyncRuns)
      .set({ status: 'cancelled', errorCode, finishedAt: new Date(), retryAt: null })
      .where(and(eq(storygraphSyncRuns.id, id), eq(storygraphSyncRuns.status, 'paused')))
      .returning();
    return row ?? null;
  }

  /** Cancels a run no worker of this process drives: a paused one, or a running one left by a restart. */
  async cancelUnfinished(where: { id: number } | { userId: number }): Promise<StorygraphSyncRun | null> {
    const target = 'id' in where ? eq(storygraphSyncRuns.id, where.id) : eq(storygraphSyncRuns.userId, where.userId);
    const [row] = await this.db
      .update(storygraphSyncRuns)
      .set({ status: 'cancelled', errorCode: null, finishedAt: new Date(), retryAt: null })
      .where(and(target, inArray(storygraphSyncRuns.status, UNFINISHED)))
      .returning();
    return row ?? null;
  }

  /** Running runs no live worker owns whose heartbeat is older than the cutoff: the pass died without ending them. */
  async failStale(heartbeatBefore: Date, liveRunIds: readonly number[]): Promise<StorygraphSyncRun[]> {
    return await this.db
      .update(storygraphSyncRuns)
      .set({ status: 'failed', errorCode: 'interrupted', finishedAt: new Date() })
      .where(
        and(
          eq(storygraphSyncRuns.status, 'running'),
          or(lt(storygraphSyncRuns.heartbeatAt, heartbeatBefore), isNull(storygraphSyncRuns.heartbeatAt)),
          liveRunIds.length > 0 ? notInArray(storygraphSyncRuns.id, [...liveRunIds]) : undefined,
        ),
      )
      .returning();
  }

  async findByIds(ids: readonly number[]): Promise<StorygraphSyncRun[]> {
    if (ids.length === 0) return [];
    return await this.db
      .select()
      .from(storygraphSyncRuns)
      .where(inArray(storygraphSyncRuns.id, [...ids]));
  }

  async dismiss(id: number): Promise<StorygraphSyncRun | null> {
    const [row] = await this.db
      .update(storygraphSyncRuns)
      .set({ dismissedAt: new Date() })
      .where(and(eq(storygraphSyncRuns.id, id), inArray(storygraphSyncRuns.status, ENDED_BADLY), isNull(storygraphSyncRuns.dismissedAt)))
      .returning();
    return row ?? null;
  }

  async countForJobs(owner: StorygraphRunOwner, cutoffAt: Date): Promise<{ running: number; paused: number; failed: number }> {
    const [row] = await this.db
      .select({
        running: sql<number>`count(*) filter (where ${storygraphSyncRuns.status} = 'running')`.mapWith(Number),
        paused: sql<number>`count(*) filter (where ${storygraphSyncRuns.status} = 'paused')`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${this.failedShown(cutoffAt)})`.mapWith(Number),
      })
      .from(storygraphSyncRuns)
      .where(and(inArray(storygraphSyncRuns.status, ['running', 'paused', 'failed']), this.owned(owner)));
    return { running: row?.running ?? 0, paused: row?.paused ?? 0, failed: row?.failed ?? 0 };
  }

  async pageForJobs(query: StorygraphRunPageQuery): Promise<StorygraphRunPageRow[]> {
    if (query.view === 'needs-you') return [];
    return query.view === 'queue' ? await this.queuePage(query) : await this.settledPage(query);
  }

  /** Running runs first, then the paused ones, in the bands every type shares (0 running, 1 queued, 2 paused). */
  private async queuePage(query: StorygraphRunPageQuery): Promise<StorygraphRunPageRow[]> {
    const group = sql<number>`case when ${storygraphSyncRuns.status} = 'running' then 0 else 2 end`;
    const at = sql`case when ${storygraphSyncRuns.status} = 'running' then coalesce(${storygraphSyncRuns.startedAt}, ${storygraphSyncRuns.createdAt}) else coalesce(${storygraphSyncRuns.pausedAt}, ${storygraphSyncRuns.createdAt}) end`;
    const columns: KeysetColumns = {
      prefix: [
        { kind: 'number', expr: group },
        // Accounts sync side by side, so there is no place in a line. A cast, not a bare 0: ORDER BY reads a bare
        // integer as a column position.
        { kind: 'number', expr: sql`0::int` },
      ],
      suffix: [{ kind: 'time', expr: at }],
      id: { kind: 'number', expr: sql`${storygraphSyncRuns.id}` },
    };
    const rows = await this.db
      .select({ run: storygraphSyncRuns, requesterName: users.name, group: sql<number>`${group}`.mapWith(Number), at: microseconds(at) })
      .from(storygraphSyncRuns)
      .leftJoin(users, eq(users.id, storygraphSyncRuns.userId))
      .where(
        and(
          inArray(storygraphSyncRuns.status, UNFINISHED),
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
  private async settledPage(query: StorygraphRunPageQuery): Promise<StorygraphRunPageRow[]> {
    const columns: KeysetColumns = {
      prefix: [{ kind: 'time', expr: sql`${storygraphSyncRuns.finishedAt}` }],
      suffix: [],
      id: { kind: 'number', expr: sql`${storygraphSyncRuns.id}` },
    };
    const shown = query.view === 'failed' ? this.failedShown(query.cutoffAt) : this.historyShown(query.cutoffAt);
    const rows = await this.db
      .select({ run: storygraphSyncRuns, requesterName: users.name, finish: microseconds(sql`${storygraphSyncRuns.finishedAt}`) })
      .from(storygraphSyncRuns)
      .leftJoin(users, eq(users.id, storygraphSyncRuns.userId))
      .where(
        and(
          isNotNull(storygraphSyncRuns.finishedAt),
          shown,
          this.owned(query.owner),
          query.after ? afterPosition(columns, query.view, query.after, query.typeIndex) : undefined,
        ),
      )
      .orderBy(...keysetOrder(columns, query.view))
      .limit(query.limit);
    return rows.map(({ run, requesterName, finish }) => ({ ...run, requesterName, key: { prefix: [finish], suffix: [], id: run.id } }));
  }

  async loadBlock(): Promise<StorygraphServerBlockRow | null> {
    const [row] = await this.db.select().from(storygraphServerBlock).where(eq(storygraphServerBlock.id, 1));
    return row ?? null;
  }

  async saveBlock(block: Omit<StorygraphServerBlockRow, 'id'>): Promise<void> {
    await this.db
      .insert(storygraphServerBlock)
      .values({ id: 1, ...block })
      .onConflictDoUpdate({ target: storygraphServerBlock.id, set: block });
  }

  async clearBlock(): Promise<void> {
    await this.db.delete(storygraphServerBlock).where(eq(storygraphServerBlock.id, 1));
  }

  private failedShown(cutoffAt: Date): SQL {
    return and(
      inArray(storygraphSyncRuns.status, ENDED_BADLY),
      isNull(storygraphSyncRuns.dismissedAt),
      sql`${storygraphSyncRuns.finishedAt} > ${cutoffAt}`,
    )!;
  }

  private historyShown(cutoffAt: Date): SQL {
    return or(
      inArray(storygraphSyncRuns.status, ['completed', 'cancelled']),
      and(
        inArray(storygraphSyncRuns.status, ENDED_BADLY),
        or(isNotNull(storygraphSyncRuns.dismissedAt), lte(storygraphSyncRuns.finishedAt, cutoffAt)),
      ),
    )!;
  }

  private owned(owner: StorygraphRunOwner): SQL | undefined {
    return owner === null ? undefined : eq(storygraphSyncRuns.userId, owner.id);
  }

  private async unfinished(tx: Tx, userId: number): Promise<StorygraphSyncRun | null> {
    const [row] = await tx
      .select()
      .from(storygraphSyncRuns)
      .where(and(eq(storygraphSyncRuns.userId, userId), inArray(storygraphSyncRuns.status, UNFINISHED)));
    return row ?? null;
  }

  private async lock(tx: Tx, userId: number): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${RUN_LOCK}), ${userId})`);
  }
}
