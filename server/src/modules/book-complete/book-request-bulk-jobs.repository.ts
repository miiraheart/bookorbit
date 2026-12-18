import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { JobView } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { bookRequestBulkBatches, bookRequestBulkItems } from '../../db/schema';
import type { JobKey, JobPosition, KeysetColumns } from '../jobs/job-keyset';
import { afterPosition, keysetOrder, microseconds } from '../jobs/job-keyset';
import { closedByStop, type BulkBatchRow } from './book-request-bulk.repository';

type Db = NodePgDatabase<typeof schema>;

const b = bookRequestBulkBatches;
const i = bookRequestBulkItems;
const OPEN = inArray(b.status, ['queued', 'running']);

export interface BulkJobsPageQuery {
  view: JobView;
  owner: { id: number } | null;
  cutoffAt: Date;
  after: JobPosition | null;
  typeIndex: number;
  limit: number;
}

export interface BulkJobPageRow extends BulkBatchRow {
  key: JobKey;
  requesterName: string | null;
  total: number;
  done: number;
  /** Books with at least one format that could not be asked for. */
  failedBooks: number;
}

/** The Jobs area's reads of bulk requests: one row per batch, in the shared keyset order. */
@Injectable()
export class BookRequestBulkJobsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  pageForJobs(query: BulkJobsPageQuery): Promise<BulkJobPageRow[]> {
    if (query.view === 'needs-you') return Promise.resolve([]);
    return query.view === 'queue' ? this.queuePage(query) : this.endedPage(query);
  }

  async countForJobs(owner: { id: number } | null, cutoffAt: Date): Promise<{ running: number; queued: number; failed: number }> {
    const failed = this.failedShown(cutoffAt);
    const [row] = await this.db
      .select({
        running: sql<number>`count(*) filter (where ${b.status} = 'running')`.mapWith(Number),
        queued: sql<number>`count(*) filter (where ${b.status} = 'queued')`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${failed})`.mapWith(Number),
      })
      .from(b)
      .where(and(or(OPEN, failed), this.owned(owner)));
    return { running: row?.running ?? 0, queued: row?.queued ?? 0, failed: row?.failed ?? 0 };
  }

  /** Books asked for so far and in all, per batch, for the progress of rows on one page. */
  private counts() {
    return {
      total: sql<number>`(select count(*) from ${i} where ${i.batchId} = ${b.id})`.mapWith(Number),
      done: sql<number>`(select count(*) from ${i} where ${i.batchId} = ${b.id} and ${i.status} = 'done' and not ${closedByStop(i)})`.mapWith(Number),
      failedBooks: sql<number>`(select count(*) from ${i} where ${i.batchId} = ${b.id} and ${i.halves} @> '[{"outcome":"failed"}]'::jsonb)`.mapWith(
        Number,
      ),
    };
  }

  /** Running batches, then waiting ones, oldest first. Batches take turns, so none has a place in a line. */
  private async queuePage(query: BulkJobsPageQuery): Promise<BulkJobPageRow[]> {
    const group = sql<number>`case when ${b.status} = 'running' then 0 else 1 end`;
    const at = microseconds(sql`${b.createdAt}`);
    const columns: KeysetColumns = {
      prefix: [
        { kind: 'number', expr: group },
        { kind: 'number', expr: sql`(0)::int` },
      ],
      suffix: [{ kind: 'number', expr: at }],
      id: { kind: 'number', expr: sql`${b.id}` },
    };
    const rows = await this.db
      .select({ row: b, requesterName: schema.users.name, band: sql<number>`${group}`.mapWith(Number), at, ...this.counts() })
      .from(b)
      .leftJoin(schema.users, eq(schema.users.id, b.userId))
      .where(and(OPEN, this.owned(query.owner), query.after ? afterPosition(columns, 'queue', query.after, query.typeIndex) : undefined))
      .orderBy(...keysetOrder(columns, 'queue'))
      .limit(query.limit);
    return rows.map(({ row, requesterName, band, at: since, total, done, failedBooks }) => ({
      ...row,
      requesterName,
      total,
      done,
      failedBooks,
      key: { prefix: [band, 0], suffix: [since], id: row.id },
    }));
  }

  /** Failed and History, newest end first. */
  private async endedPage(query: BulkJobsPageQuery): Promise<BulkJobPageRow[]> {
    const finish = sql`coalesce(${b.finishedAt}, ${b.createdAt})`;
    const columns: KeysetColumns = { prefix: [{ kind: 'time', expr: finish }], suffix: [], id: { kind: 'number', expr: sql`${b.id}` } };
    const rows = await this.db
      .select({ row: b, requesterName: schema.users.name, finish: microseconds(finish), ...this.counts() })
      .from(b)
      .leftJoin(schema.users, eq(schema.users.id, b.userId))
      .where(
        and(
          query.view === 'failed' ? this.failedShown(query.cutoffAt) : this.historyShown(query.cutoffAt),
          this.owned(query.owner),
          query.after ? afterPosition(columns, query.view, query.after, query.typeIndex) : undefined,
        ),
      )
      .orderBy(...keysetOrder(columns, query.view))
      .limit(query.limit);
    return rows.map(({ row, requesterName, finish: at, total, done, failedBooks }) => ({
      ...row,
      requesterName,
      total,
      done,
      failedBooks,
      key: { prefix: [at], suffix: [], id: row.id },
    }));
  }

  private failedShown(cutoffAt: Date): SQL {
    return and(eq(b.status, 'failed'), sql`${b.finishedAt} > ${cutoffAt}`)!;
  }

  private historyShown(cutoffAt: Date): SQL {
    return or(inArray(b.status, ['completed', 'cancelled']), and(eq(b.status, 'failed'), sql`${b.finishedAt} <= ${cutoffAt}`))!;
  }

  private owned(owner: { id: number } | null): SQL | undefined {
    return owner === null ? undefined : eq(b.userId, owner.id);
  }
}
