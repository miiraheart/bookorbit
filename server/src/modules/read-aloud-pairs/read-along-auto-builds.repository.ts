import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { JobView } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { readAlongAutoBuilds } from '../../db/schema';
import type { JobKey, JobPosition, KeysetColumns } from '../jobs/job-keyset';
import { afterPosition, keysetOrder, microseconds } from '../jobs/job-keyset';

type Db = NodePgDatabase<typeof schema>;

export type AutoBuildRow = typeof readAlongAutoBuilds.$inferSelect;
export type AutoBuildPageRow = AutoBuildRow & { key: JobKey; requesterName: string | null };

const a = readAlongAutoBuilds;

export interface AutoBuildPageQuery {
  view: JobView;
  owner: { id: number } | null;
  cutoffAt: Date;
  after: JobPosition | null;
  typeIndex: number;
  limit: number;
}

/** Each try of "build read-along automatically for new pairs", as a row the Jobs page lists. */
@Injectable()
export class ReadAlongAutoBuildsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async start(userId: number, audiobookBookId: number, ebookBookId: number): Promise<AutoBuildRow> {
    const [row] = await this.db.insert(a).values({ userId, audiobookBookId, ebookBookId, status: 'running' }).returning();
    return row!;
  }

  async complete(id: number, readAlongJobId: string): Promise<void> {
    await this.db
      .update(a)
      .set({ status: 'completed', readAlongJobId, finishedAt: new Date() })
      .where(and(eq(a.id, id), eq(a.status, 'running')));
  }

  async fail(id: number, errorCode: string): Promise<void> {
    await this.db
      .update(a)
      .set({ status: 'failed', errorCode, finishedAt: new Date() })
      .where(and(eq(a.id, id), eq(a.status, 'running')));
  }

  /** A try still running that was made before `before` died, with the last server or before its end was written. Returns their owners. */
  async failInterrupted(before: Date): Promise<number[]> {
    const rows = await this.db
      .update(a)
      .set({ status: 'failed', errorCode: 'interrupted', finishedAt: new Date() })
      .where(and(eq(a.status, 'running'), lt(a.createdAt, before)))
      .returning({ userId: a.userId });
    return rows.map((row) => row.userId);
  }

  async dismiss(id: number): Promise<AutoBuildRow | null> {
    const [row] = await this.db
      .update(a)
      .set({ dismissedAt: new Date() })
      .where(and(eq(a.id, id), eq(a.status, 'failed'), sql`${a.dismissedAt} is null`))
      .returning();
    return row ?? null;
  }

  findByIds(ids: number[]): Promise<AutoBuildRow[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.db.select().from(a).where(inArray(a.id, ids));
  }

  async pageForJobs(query: AutoBuildPageQuery): Promise<AutoBuildPageRow[]> {
    if (query.view === 'needs-you') return [];
    return query.view === 'queue' ? this.queuePage(query) : this.endedPage(query);
  }

  async countForJobs(owner: { id: number } | null, cutoffAt: Date): Promise<{ running: number; failed: number }> {
    const failed = this.failedShown(cutoffAt);
    const [row] = await this.db
      .select({
        running: sql<number>`count(*) filter (where ${a.status} = 'running')`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${failed})`.mapWith(Number),
      })
      .from(a)
      .where(and(or(eq(a.status, 'running'), failed), this.owned(owner)));
    return { running: row?.running ?? 0, failed: row?.failed ?? 0 };
  }

  private async queuePage(query: AutoBuildPageQuery): Promise<AutoBuildPageRow[]> {
    const at = microseconds(sql`${a.createdAt}`);
    const columns: KeysetColumns = {
      prefix: [
        { kind: 'number', expr: sql`(0)::int` },
        { kind: 'number', expr: sql`(0)::int` },
      ],
      suffix: [{ kind: 'number', expr: at }],
      id: { kind: 'number', expr: sql`${a.id}` },
    };
    const rows = await this.db
      .select({ row: a, requesterName: schema.users.name, at })
      .from(a)
      .leftJoin(schema.users, eq(schema.users.id, a.userId))
      .where(
        and(
          eq(a.status, 'running'),
          this.owned(query.owner),
          query.after ? afterPosition(columns, 'queue', query.after, query.typeIndex) : undefined,
        ),
      )
      .orderBy(...keysetOrder(columns, 'queue'))
      .limit(query.limit);
    return rows.map(({ row, requesterName, at: since }) => ({ ...row, requesterName, key: { prefix: [0, 0], suffix: [since], id: row.id } }));
  }

  private async endedPage(query: AutoBuildPageQuery): Promise<AutoBuildPageRow[]> {
    const finish = sql`coalesce(${a.finishedAt}, ${a.createdAt})`;
    const columns: KeysetColumns = { prefix: [{ kind: 'time', expr: finish }], suffix: [], id: { kind: 'number', expr: sql`${a.id}` } };
    const rows = await this.db
      .select({ row: a, requesterName: schema.users.name, finish: microseconds(finish) })
      .from(a)
      .leftJoin(schema.users, eq(schema.users.id, a.userId))
      .where(
        and(
          query.view === 'failed' ? this.failedShown(query.cutoffAt) : this.historyShown(query.cutoffAt),
          this.owned(query.owner),
          query.after ? afterPosition(columns, query.view, query.after, query.typeIndex) : undefined,
        ),
      )
      .orderBy(...keysetOrder(columns, query.view))
      .limit(query.limit);
    return rows.map(({ row, requesterName, finish: at }) => ({ ...row, requesterName, key: { prefix: [at], suffix: [], id: row.id } }));
  }

  private failedShown(cutoffAt: Date): SQL {
    return and(eq(a.status, 'failed'), sql`${a.dismissedAt} is null`, sql`${a.finishedAt} > ${cutoffAt}`)!;
  }

  private historyShown(cutoffAt: Date): SQL {
    return or(eq(a.status, 'completed'), and(eq(a.status, 'failed'), or(sql`${a.finishedAt} <= ${cutoffAt}`, sql`${a.dismissedAt} is not null`)))!;
  }

  private owned(owner: { id: number } | null): SQL | undefined {
    return owner === null ? undefined : eq(a.userId, owner.id);
  }
}
