import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { JobView, WordsHealthErrorCode, WordsHealthTrigger } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { users, wordsHealthChecks as c, type WordsHealthCheckRow } from '../../db/schema';
import { afterPosition, keysetOrder, microseconds, type JobKey, type JobPosition, type KeysetColumns } from '../jobs/job-keyset';

type Db = NodePgDatabase<typeof schema>;

/** Completed checks are kept a month, so a quiet Reverso is visible in History too. */
export const WORDS_HEALTH_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

export interface WordsHealthPageQuery {
  view: JobView;
  cutoffAt: Date;
  after: JobPosition | null;
  typeIndex: number;
  limit: number;
}

export interface WordsHealthPageRow extends WordsHealthCheckRow {
  key: JobKey;
}

/** The Reverso health checks as rows: one runs at a time, the ended ones are kept for a while. */
@Injectable()
export class WordsHealthRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** A new running check; null while another still runs (a unique index keeps it to one). */
  async start(trigger: WordsHealthTrigger): Promise<WordsHealthCheckRow | null> {
    const [row] = await this.db.insert(c).values({ trigger, status: 'running' }).onConflictDoNothing().returning();
    return row ?? null;
  }

  async complete(id: number): Promise<void> {
    await this.db
      .update(c)
      .set({ status: 'completed', finishedAt: new Date() })
      .where(and(eq(c.id, id), eq(c.status, 'running')));
  }

  async fail(id: number, errorCode: WordsHealthErrorCode): Promise<void> {
    await this.db
      .update(c)
      .set({ status: 'failed', errorCode, finishedAt: new Date() })
      .where(and(eq(c.id, id), eq(c.status, 'running')));
  }

  /** A check still running that began before `before` died with the last server. Returns how many. */
  async failInterrupted(before: Date): Promise<number> {
    const rows = await this.db
      .update(c)
      .set({ status: 'failed', errorCode: 'interrupted', finishedAt: new Date() })
      .where(and(eq(c.status, 'running'), lt(c.createdAt, before)))
      .returning({ id: c.id });
    return rows.length;
  }

  /** Takes a failed check out of Failed. Null when it is not one, or was already. */
  async dismissFailed(id: number): Promise<WordsHealthCheckRow | null> {
    const [row] = await this.db
      .update(c)
      .set({ dismissedAt: new Date() })
      .where(and(eq(c.id, id), eq(c.status, 'failed'), isNull(c.dismissedAt)))
      .returning();
    return row ?? null;
  }

  /** Completed checks past their keep time; failed ones stay until dismissed or aged into History. */
  async prune(now: Date): Promise<number> {
    const rows = await this.db
      .delete(c)
      .where(and(eq(c.status, 'completed'), lt(c.finishedAt, new Date(now.getTime() - WORDS_HEALTH_KEEP_MS))))
      .returning({ id: c.id });
    return rows.length;
  }

  /** Who hears about a failing check: the active superusers. */
  async activeAdminIds(): Promise<number[]> {
    const rows = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.isSuperuser, true), eq(users.active, true)));
    return rows.map((row) => row.id);
  }

  async findByIds(ids: readonly number[]): Promise<WordsHealthCheckRow[]> {
    if (ids.length === 0) return [];
    return this.db
      .select()
      .from(c)
      .where(inArray(c.id, [...ids]));
  }

  async countForJobs(cutoffAt: Date): Promise<{ running: number; failed: number }> {
    const [row] = await this.db
      .select({
        running: sql<number>`count(*) filter (where ${c.status} = 'running')`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${this.failedShown(cutoffAt)})`.mapWith(Number),
      })
      .from(c)
      .where(inArray(c.status, ['running', 'failed']));
    return { running: row?.running ?? 0, failed: row?.failed ?? 0 };
  }

  async pageForJobs(query: WordsHealthPageQuery): Promise<WordsHealthPageRow[]> {
    if (query.view === 'needs-you') return [];
    return query.view === 'queue' ? this.queuePage(query) : this.settledPage(query);
  }

  /** The check running now, in the band every type shares for running work. */
  private async queuePage(query: WordsHealthPageQuery): Promise<WordsHealthPageRow[]> {
    const columns: KeysetColumns = {
      prefix: [
        { kind: 'number', expr: sql`0` },
        { kind: 'number', expr: sql`0` },
      ],
      suffix: [{ kind: 'time', expr: sql`${c.createdAt}` }],
      id: { kind: 'number', expr: sql`${c.id}` },
    };
    const rows = await this.db
      .select({ check: c, at: microseconds(sql`${c.createdAt}`) })
      .from(c)
      .where(and(eq(c.status, 'running'), query.after ? afterPosition(columns, 'queue', query.after, query.typeIndex) : undefined))
      .orderBy(...keysetOrder(columns, 'queue'))
      .limit(query.limit);
    return rows.map(({ check, at }) => ({ ...check, key: { prefix: [0, 0], suffix: [at], id: check.id } }));
  }

  /** Failed and History by when the check ended, newest first. */
  private async settledPage(query: WordsHealthPageQuery): Promise<WordsHealthPageRow[]> {
    const columns: KeysetColumns = {
      prefix: [{ kind: 'time', expr: sql`${c.finishedAt}` }],
      suffix: [],
      id: { kind: 'number', expr: sql`${c.id}` },
    };
    const shown = query.view === 'failed' ? this.failedShown(query.cutoffAt) : this.historyShown(query.cutoffAt);
    const rows = await this.db
      .select({ check: c, finish: microseconds(sql`${c.finishedAt}`) })
      .from(c)
      .where(and(isNotNull(c.finishedAt), shown, query.after ? afterPosition(columns, query.view, query.after, query.typeIndex) : undefined))
      .orderBy(...keysetOrder(columns, query.view))
      .limit(query.limit);
    return rows.map(({ check, finish }) => ({ ...check, key: { prefix: [finish], suffix: [], id: check.id } }));
  }

  private failedShown(cutoffAt: Date): SQL {
    return and(eq(c.status, 'failed'), isNull(c.dismissedAt), sql`${c.finishedAt} > ${cutoffAt}`)!;
  }

  private historyShown(cutoffAt: Date): SQL {
    return or(eq(c.status, 'completed'), and(eq(c.status, 'failed'), or(isNotNull(c.dismissedAt), lte(c.finishedAt, cutoffAt))))!;
  }
}
