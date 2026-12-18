import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { JobView } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { bookCompletions } from '../../db/schema';
import type { JobKey, JobPosition, KeysetColumns } from '../jobs/job-keyset';
import { afterPosition, keysetOrder, microseconds } from '../jobs/job-keyset';
import type { CompletionRow } from './book-completion.repository';
import { COMPLETION_CHANGED_AT, COMPLETION_NEEDS_YOU, COMPLETION_RUNNING, COMPLETION_STOPPED } from './completion-job-states';

type Db = NodePgDatabase<typeof schema>;

const NOT_DISMISSED = sql`${bookCompletions.dismissedAt} is null`;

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

export interface CompletionJobCounts {
  running: number;
  needsYou: number;
  failed: number;
}

/** The Jobs area's reads of "complete" books, in the shared keyset order. */
@Injectable()
export class BookCompletionJobsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  pageForJobs(query: CompletionJobsPageQuery): Promise<CompletionJobPageRow[]> {
    return query.view === 'queue' ? this.queuePage(query) : this.timedPage(query);
  }

  async countForJobs(owner: { id: number } | null, cutoffAt: Date): Promise<CompletionJobCounts> {
    const failed = this.failedShown(cutoffAt);
    const [row] = await this.db
      .select({
        running: sql<number>`count(*) filter (where ${COMPLETION_RUNNING})`.mapWith(Number),
        needsYou: sql<number>`count(*) filter (where ${COMPLETION_NEEDS_YOU})`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${failed})`.mapWith(Number),
      })
      .from(bookCompletions)
      .where(and(or(COMPLETION_RUNNING, COMPLETION_NEEDS_YOU, failed), this.owned(owner)));
    return { running: row?.running ?? 0, needsYou: row?.needsYou ?? 0, failed: row?.failed ?? 0 };
  }

  findByIds(ids: number[]): Promise<CompletionRow[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.db.select().from(bookCompletions).where(inArray(bookCompletions.id, ids));
  }

  /** Every "complete" the pass works on, oldest asked for first. None waits for a slot, so all are one band. */
  private async queuePage(query: CompletionJobsPageQuery): Promise<CompletionJobPageRow[]> {
    const at = microseconds(sql`${bookCompletions.createdAt}`);
    const columns: KeysetColumns = {
      prefix: [
        { kind: 'number', expr: sql`(0)::int` },
        { kind: 'number', expr: sql`(0)::int` },
      ],
      suffix: [{ kind: 'number', expr: at }],
      id: { kind: 'number', expr: sql`${bookCompletions.id}` },
    };
    const rows = await this.db
      .select({ row: bookCompletions, requesterName: schema.users.name, at })
      .from(bookCompletions)
      .leftJoin(schema.users, eq(schema.users.id, bookCompletions.userId))
      .where(
        and(COMPLETION_RUNNING, this.owned(query.owner), query.after ? afterPosition(columns, 'queue', query.after, query.typeIndex) : undefined),
      )
      .orderBy(...keysetOrder(columns, 'queue'))
      .limit(query.limit);
    return rows.map(({ row, requesterName, at: since }) => ({ ...row, requesterName, key: { prefix: [0, 0], suffix: [since], id: row.id } }));
  }

  /** Needs you, Failed and History, newest change first. */
  private async timedPage(query: CompletionJobsPageQuery): Promise<CompletionJobPageRow[]> {
    const changed = COMPLETION_CHANGED_AT;
    const columns: KeysetColumns = {
      prefix: [{ kind: 'time', expr: changed }],
      suffix: [],
      id: { kind: 'number', expr: sql`${bookCompletions.id}` },
    };
    const rows = await this.db
      .select({ row: bookCompletions, requesterName: schema.users.name, changed: microseconds(changed) })
      .from(bookCompletions)
      .leftJoin(schema.users, eq(schema.users.id, bookCompletions.userId))
      .where(
        and(
          this.viewFilter(query.view, query.cutoffAt),
          this.owned(query.owner),
          query.after ? afterPosition(columns, query.view, query.after, query.typeIndex) : undefined,
        ),
      )
      .orderBy(...keysetOrder(columns, query.view))
      .limit(query.limit);
    return rows.map(({ row, requesterName, changed: at }) => ({ ...row, requesterName, key: { prefix: [at], suffix: [], id: row.id } }));
  }

  private viewFilter(view: JobView, cutoffAt: Date): SQL {
    if (view === 'needs-you') return COMPLETION_NEEDS_YOU;
    if (view === 'failed') return this.failedShown(cutoffAt);
    return or(
      inArray(bookCompletions.state, ['ready', 'cancelled']),
      and(COMPLETION_STOPPED, or(sql`${COMPLETION_CHANGED_AT} <= ${cutoffAt}`, sql`${bookCompletions.dismissedAt} is not null`)),
    )!;
  }

  private failedShown(cutoffAt: Date): SQL {
    return and(COMPLETION_STOPPED, NOT_DISMISSED, sql`${COMPLETION_CHANGED_AT} > ${cutoffAt}`)!;
  }

  private owned(owner: { id: number } | null): SQL | undefined {
    return owner === null ? undefined : eq(bookCompletions.userId, owner.id);
  }
}
