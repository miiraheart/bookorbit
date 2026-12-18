import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { JobView, WordsUpkeepErrorCode, WordsUpkeepTask, WordsUpkeepTrigger } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { wordsUpkeepRuns as r, type WordsUpkeepRunRow } from '../../db/schema';
import { afterPosition, keysetOrder, microseconds, type JobKey, type JobPosition, type KeysetColumns } from '../jobs/job-keyset';

type Db = NodePgDatabase<typeof schema>;

/** Completed runs are kept a month, so a quiet Reverso and the sweeps stay visible in History. */
export const WORDS_UPKEEP_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

export interface WordsUpkeepPageQuery {
  view: JobView;
  cutoffAt: Date;
  after: JobPosition | null;
  typeIndex: number;
  limit: number;
}

export interface WordsUpkeepPageRow extends WordsUpkeepRunRow {
  key: JobKey;
}

/** The upkeep runs as rows: one run of each task at a time, the ended ones kept for a while. */
@Injectable()
export class WordsUpkeepRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** A new running run of the task; null while another run of it is still running (a unique index keeps it to one). */
  async start(task: WordsUpkeepTask, trigger: WordsUpkeepTrigger): Promise<WordsUpkeepRunRow | null> {
    const [row] = await this.db.insert(r).values({ task, trigger, status: 'running' }).onConflictDoNothing().returning();
    return row ?? null;
  }

  async complete(id: number): Promise<void> {
    await this.db
      .update(r)
      .set({ status: 'completed', finishedAt: new Date() })
      .where(and(eq(r.id, id), eq(r.status, 'running')));
  }

  async fail(id: number, errorCode: WordsUpkeepErrorCode): Promise<void> {
    await this.db
      .update(r)
      .set({ status: 'failed', errorCode, finishedAt: new Date() })
      .where(and(eq(r.id, id), eq(r.status, 'running')));
  }

  /** A run still running that began before `before` is dead: the last server stopped, or its end was never written. Returns how many. */
  async failInterrupted(before: Date): Promise<number> {
    const rows = await this.db
      .update(r)
      .set({ status: 'failed', errorCode: 'interrupted', finishedAt: new Date() })
      .where(and(eq(r.status, 'running'), lt(r.createdAt, before)))
      .returning({ id: r.id });
    return rows.length;
  }

  /** Takes a failed run out of Failed. Null when it is not one, or was already. */
  async dismissFailed(id: number): Promise<WordsUpkeepRunRow | null> {
    const [row] = await this.db
      .update(r)
      .set({ dismissedAt: new Date() })
      .where(and(eq(r.id, id), eq(r.status, 'failed'), isNull(r.dismissedAt)))
      .returning();
    return row ?? null;
  }

  /** Completed runs past their keep time; failed ones stay until dismissed or aged into History. */
  async prune(now: Date): Promise<void> {
    await this.db.delete(r).where(and(eq(r.status, 'completed'), lt(r.finishedAt, new Date(now.getTime() - WORDS_UPKEEP_KEEP_MS))));
  }

  async findByIds(ids: readonly number[]): Promise<WordsUpkeepRunRow[]> {
    if (ids.length === 0) return [];
    return this.db
      .select()
      .from(r)
      .where(inArray(r.id, [...ids]));
  }

  async countForJobs(cutoffAt: Date): Promise<{ running: number; failed: number }> {
    const [row] = await this.db
      .select({
        running: sql<number>`count(*) filter (where ${r.status} = 'running')`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${this.failedShown(cutoffAt)})`.mapWith(Number),
      })
      .from(r)
      .where(inArray(r.status, ['running', 'failed']));
    return { running: row?.running ?? 0, failed: row?.failed ?? 0 };
  }

  async pageForJobs(query: WordsUpkeepPageQuery): Promise<WordsUpkeepPageRow[]> {
    if (query.view === 'needs-you') return [];
    return query.view === 'queue' ? this.queuePage(query) : this.settledPage(query);
  }

  /** The runs going now, in the band every type shares for running work. */
  private async queuePage(query: WordsUpkeepPageQuery): Promise<WordsUpkeepPageRow[]> {
    const columns: KeysetColumns = {
      prefix: [
        { kind: 'number', expr: sql`0` },
        { kind: 'number', expr: sql`0` },
      ],
      suffix: [{ kind: 'time', expr: sql`${r.createdAt}` }],
      id: { kind: 'number', expr: sql`${r.id}` },
    };
    const rows = await this.db
      .select({ run: r, at: microseconds(sql`${r.createdAt}`) })
      .from(r)
      .where(and(eq(r.status, 'running'), query.after ? afterPosition(columns, 'queue', query.after, query.typeIndex) : undefined))
      .orderBy(...keysetOrder(columns, 'queue'))
      .limit(query.limit);
    return rows.map(({ run, at }) => ({ ...run, key: { prefix: [0, 0], suffix: [at], id: run.id } }));
  }

  /** Failed and History by when the run ended, newest first. */
  private async settledPage(query: WordsUpkeepPageQuery): Promise<WordsUpkeepPageRow[]> {
    const columns: KeysetColumns = {
      prefix: [{ kind: 'time', expr: sql`${r.finishedAt}` }],
      suffix: [],
      id: { kind: 'number', expr: sql`${r.id}` },
    };
    const shown = query.view === 'failed' ? this.failedShown(query.cutoffAt) : this.historyShown(query.cutoffAt);
    const rows = await this.db
      .select({ run: r, finish: microseconds(sql`${r.finishedAt}`) })
      .from(r)
      .where(and(isNotNull(r.finishedAt), shown, query.after ? afterPosition(columns, query.view, query.after, query.typeIndex) : undefined))
      .orderBy(...keysetOrder(columns, query.view))
      .limit(query.limit);
    return rows.map(({ run, finish }) => ({ ...run, key: { prefix: [finish], suffix: [], id: run.id } }));
  }

  private failedShown(cutoffAt: Date): SQL {
    return and(eq(r.status, 'failed'), isNull(r.dismissedAt), sql`${r.finishedAt} > ${cutoffAt}`)!;
  }

  private historyShown(cutoffAt: Date): SQL {
    return or(eq(r.status, 'completed'), and(eq(r.status, 'failed'), or(isNotNull(r.dismissedAt), lte(r.finishedAt, cutoffAt))))!;
  }
}
