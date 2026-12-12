import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { BOOK_COMPLETION_TERMINAL_STATES, type JobView } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { bookCompletions } from '../../db/schema';
import type { JobKey, JobPosition, KeysetColumns } from '../jobs/job-keyset';
import { afterPosition, keysetOrder, microseconds } from '../jobs/job-keyset';
import type { CompletionRow } from './book-completion.repository';

type Db = NodePgDatabase<typeof schema>;

export const COMPLETION_RUNNING_STATES = ['waiting', 'linking', 'pairing', 'building'] as const;
const STOPPED_STATES = ['attention', 'failed'] as const;

export interface CompletionJobsPageQuery {
  view: JobView;
  owner: { id: number } | null;
  cutoffAt: Date;
  after: JobPosition | null;
  typeIndex: number;
  limit: number;
}

export interface CompletionJobPageRow extends CompletionRow {
  key: JobKey;
  requesterName: string | null;
}

/** A "complete" the advancing pass still carries: not ended, and asked for inside the last month. */
const OPEN = sql`${notInArray(bookCompletions.state, [...BOOK_COMPLETION_TERMINAL_STATES])} and ${bookCompletions.createdAt} > now() - interval '30 days'`;

/** The Jobs area's reads of "complete" books, in the shared keyset order. */
@Injectable()
export class BookCompletionJobsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async pageForJobs(query: CompletionJobsPageQuery): Promise<CompletionJobPageRow[]> {
    if (query.view === 'needs-you') return [];
    return query.view === 'queue' ? await this.queuePage(query) : await this.endedPage(query);
  }

  async countForJobs(owner: { id: number } | null, cutoffAt: Date): Promise<{ queue: number; failed: number; running: number }> {
    const running = inArray(bookCompletions.state, [...COMPLETION_RUNNING_STATES]);
    const [row] = await this.db
      .select({
        queue: sql<number>`count(*) filter (where ${OPEN})`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${this.failedShown(cutoffAt)})`.mapWith(Number),
        running: sql<number>`count(*) filter (where ${OPEN} and ${running})`.mapWith(Number),
      })
      .from(bookCompletions)
      .where(and(or(OPEN, this.failedShown(cutoffAt)), this.owned(owner)));
    return { queue: row?.queue ?? 0, failed: row?.failed ?? 0, running: row?.running ?? 0 };
  }

  findByIds(ids: number[]): Promise<CompletionRow[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.db.select().from(bookCompletions).where(inArray(bookCompletions.id, ids));
  }

  /** Ones under way first, then those waiting on a person to review the read-along, oldest first. */
  private async queuePage(query: CompletionJobsPageQuery): Promise<CompletionJobPageRow[]> {
    const group = sql<number>`case when ${inArray(bookCompletions.state, [...COMPLETION_RUNNING_STATES])} then 0 else 1 end`;
    const at = microseconds(sql`${bookCompletions.createdAt}`);
    const columns: KeysetColumns = {
      prefix: [
        { kind: 'number', expr: group },
        { kind: 'number', expr: sql`(0)::int` },
      ],
      suffix: [{ kind: 'number', expr: at }],
      id: { kind: 'number', expr: sql`${bookCompletions.id}` },
    };
    const rows = await this.db
      .select({ row: bookCompletions, requesterName: schema.users.name, group: sql<number>`${group}`.mapWith(Number), at })
      .from(bookCompletions)
      .leftJoin(schema.users, eq(schema.users.id, bookCompletions.userId))
      .where(and(OPEN, this.owned(query.owner), query.after ? afterPosition(columns, 'queue', query.after, query.typeIndex) : undefined))
      .orderBy(...keysetOrder(columns, 'queue'))
      .limit(query.limit);
    return rows.map(({ row, requesterName, group: band, at: since }) => ({
      ...row,
      requesterName,
      key: { prefix: [band, 0], suffix: [since], id: row.id },
    }));
  }

  /** Failed and History, newest change first. */
  private async endedPage(query: CompletionJobsPageQuery): Promise<CompletionJobPageRow[]> {
    const finish = sql`${bookCompletions.updatedAt}`;
    const columns: KeysetColumns = { prefix: [{ kind: 'time', expr: finish }], suffix: [], id: { kind: 'number', expr: sql`${bookCompletions.id}` } };
    const rows = await this.db
      .select({ row: bookCompletions, requesterName: schema.users.name, finish: microseconds(finish) })
      .from(bookCompletions)
      .leftJoin(schema.users, eq(schema.users.id, bookCompletions.userId))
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
    return and(inArray(bookCompletions.state, [...STOPPED_STATES]), sql`${bookCompletions.updatedAt} > ${cutoffAt}`)!;
  }

  /** Ready ones, stopped ones aged out of Failed, and open ones the advancing pass gave up on. */
  private historyShown(cutoffAt: Date): SQL {
    return or(
      eq(bookCompletions.state, 'ready'),
      and(inArray(bookCompletions.state, [...STOPPED_STATES]), sql`${bookCompletions.updatedAt} <= ${cutoffAt}`),
      and(notInArray(bookCompletions.state, [...BOOK_COMPLETION_TERMINAL_STATES]), sql`${bookCompletions.createdAt} <= now() - interval '30 days'`),
    )!;
  }

  private owned(owner: { id: number } | null): SQL | undefined {
    return owner === null ? undefined : eq(bookCompletions.userId, owner.id);
  }
}
