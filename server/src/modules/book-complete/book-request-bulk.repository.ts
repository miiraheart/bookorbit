import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { BulkRequestAction, BulkRequestHalfResult, BulkRequestItemPayload, BulkSkipReason } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { bookRequestBulkBatches, bookRequestBulkItems } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export type BulkBatchRow = typeof bookRequestBulkBatches.$inferSelect;
export type BulkItemRow = typeof bookRequestBulkItems.$inferSelect;

/** A book a cancel or the self-serve limit closed before it was reached: every half of it carries that stop. */
export function closedByStop(items: typeof bookRequestBulkItems): SQL {
  return sql`(jsonb_array_length(${items.halves}) > 0 and not exists (select 1 from jsonb_array_elements(${items.halves}) h where coalesce(h->>'reason', '') not in ('cancelled', 'selfServeLimit')))`;
}

@Injectable()
export class BookRequestBulkRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async createBatch(userId: number, action: BulkRequestAction, items: BulkRequestItemPayload[]): Promise<number> {
    return this.db.transaction(async (tx) => {
      const [batch] = await tx.insert(bookRequestBulkBatches).values({ userId, action }).returning({ id: bookRequestBulkBatches.id });
      await tx.insert(bookRequestBulkItems).values(items.map((payload, position) => ({ batchId: batch.id, position, payload })));
      return batch.id;
    });
  }

  async findBatch(batchId: number): Promise<{ batch: BulkBatchRow; items: BulkItemRow[] } | null> {
    const [batch] = await this.db.select().from(bookRequestBulkBatches).where(eq(bookRequestBulkBatches.id, batchId));
    if (!batch) return null;
    const items = await this.db
      .select()
      .from(bookRequestBulkItems)
      .where(eq(bookRequestBulkItems.batchId, batchId))
      .orderBy(asc(bookRequestBulkItems.position));
    return { batch, items };
  }

  /**
   * The next item to work on: one left running by a restart first, even in a batch stopped meanwhile, then, among batches that have
   * not stopped, the earliest position of any batch (oldest batch first on a tie), so batches take
   * turns and one long batch never holds a short one back until it ends.
   */
  async nextItem(): Promise<{ item: BulkItemRow; batch: BulkBatchRow } | null> {
    const [row] = await this.db
      .select({ item: bookRequestBulkItems, batch: bookRequestBulkBatches })
      .from(bookRequestBulkItems)
      .innerJoin(bookRequestBulkBatches, eq(bookRequestBulkBatches.id, bookRequestBulkItems.batchId))
      .where(
        or(
          eq(bookRequestBulkItems.status, 'running'),
          and(eq(bookRequestBulkItems.status, 'queued'), sql`${bookRequestBulkBatches.stoppedReason} is null`),
        ),
      )
      .orderBy(
        sql`case when ${bookRequestBulkItems.status} = 'running' then 0 else 1 end`,
        asc(bookRequestBulkItems.position),
        asc(bookRequestBulkItems.batchId),
      )
      .limit(1);
    return row ?? null;
  }

  /** The status of each request, for pacing: a request still searching holds the queue. */
  async findRequestStatuses(requestIds: number[]): Promise<Map<number, string>> {
    if (requestIds.length === 0) return new Map();
    const rows = await this.db
      .select({ id: schema.bookRequests.id, status: schema.bookRequests.status })
      .from(schema.bookRequests)
      .where(inArray(schema.bookRequests.id, requestIds));
    return new Map(rows.map((row) => [row.id, row.status]));
  }

  /** The item goes running, and its batch with it when this is the batch's first. True when the batch just started. */
  /**
   * Starts a book, unless a cancel or a stop closed it since it was picked. `batchStarted`: this was
   * the batch's first book.
   */
  async markRunning(itemId: number, batchId: number): Promise<{ claimed: boolean; batchStarted: boolean }> {
    return this.db.transaction(async (tx) => {
      const claimed = await tx
        .update(bookRequestBulkItems)
        .set({ status: 'running', updatedAt: new Date() })
        .where(and(eq(bookRequestBulkItems.id, itemId), inArray(bookRequestBulkItems.status, ['queued', 'running'])))
        .returning({ id: bookRequestBulkItems.id });
      if (claimed.length === 0) return { claimed: false, batchStarted: false };
      const started = await tx
        .update(bookRequestBulkBatches)
        .set({ status: 'running', startedAt: sql`coalesce(${bookRequestBulkBatches.startedAt}, now())` })
        .where(and(eq(bookRequestBulkBatches.id, batchId), eq(bookRequestBulkBatches.status, 'queued')))
        .returning({ id: bookRequestBulkBatches.id });
      return { claimed: true, batchStarted: started.length > 0 };
    });
  }

  /**
   * Ends every batch (or the one named) with nothing left queued or running: cancelled or failed
   * when it was stopped for that reason, else completed. Batches from before runs were recorded get
   * their state the same way at boot. Returns the batches it ended, with their owners.
   */
  async settleBatches(batchId?: number): Promise<Pick<BulkBatchRow, 'id' | 'userId' | 'action' | 'status' | 'stoppedReason' | 'createdAt'>[]> {
    const b = bookRequestBulkBatches;
    const i = bookRequestBulkItems;
    const scope = batchId === undefined ? undefined : eq(b.id, batchId);
    const reached = sql`(${i.status} = 'running' or (${i.status} = 'done' and not ${closedByStop(i)}))`;
    await this.db
      .update(b)
      .set({ status: 'running', startedAt: sql`coalesce(${b.startedAt}, ${b.createdAt})` })
      .where(and(scope, eq(b.status, 'queued'), sql`exists (select 1 from ${i} where ${i.batchId} = ${b.id} and ${reached})`));
    return this.db
      .update(b)
      .set({
        status: sql`case ${b.stoppedReason} when 'cancelled' then 'cancelled' when 'selfServeLimit' then 'failed' else 'completed' end`,
        startedAt: sql`case when exists (select 1 from ${i} where ${i.batchId} = ${b.id} and ${reached}) then coalesce(${b.startedAt}, ${b.createdAt}) else ${b.startedAt} end`,
        finishedAt: sql`coalesce((select max(${i.updatedAt}) from ${i} where ${i.batchId} = ${b.id}), now())`,
      })
      .where(
        and(
          scope,
          inArray(b.status, ['queued', 'running']),
          sql`not exists (select 1 from ${i} where ${i.batchId} = ${b.id} and ${i.status} in ('queued', 'running'))`,
        ),
      )
      .returning({ id: b.id, userId: b.userId, action: b.action, status: b.status, stoppedReason: b.stoppedReason, createdAt: b.createdAt });
  }

  findBatchesByIds(ids: number[]): Promise<BulkBatchRow[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.db.select().from(bookRequestBulkBatches).where(inArray(bookRequestBulkBatches.id, ids));
  }

  /**
   * What a running item has asked for so far, saved before anything else can fail, so a retry or a
   * restart knows these requests are its own. The item stays running.
   */
  async recordHalves(itemId: number, halves: BulkRequestHalfResult[]): Promise<void> {
    await this.db
      .update(bookRequestBulkItems)
      .set({ halves, updatedAt: new Date() })
      .where(and(eq(bookRequestBulkItems.id, itemId), eq(bookRequestBulkItems.status, 'running')));
  }

  async finishItem(itemId: number, halves: BulkRequestHalfResult[], completionId: number | null): Promise<void> {
    await this.db
      .update(bookRequestBulkItems)
      .set({ status: 'done', halves, completionId, updatedAt: new Date() })
      .where(eq(bookRequestBulkItems.id, itemId));
  }

  /**
   * Ends a batch early: its queued items are closed with the same reason on each half. Only a batch
   * not already stopped or ended is stopped; false when there was nothing to stop.
   */
  async stopBatch(
    batchId: number,
    reason: BulkSkipReason,
    halvesFor: (payload: BulkRequestItemPayload) => BulkRequestHalfResult[],
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const stopped = await tx
        .update(bookRequestBulkBatches)
        .set({ stoppedReason: reason })
        .where(
          and(
            eq(bookRequestBulkBatches.id, batchId),
            sql`${bookRequestBulkBatches.stoppedReason} is null`,
            inArray(bookRequestBulkBatches.status, ['queued', 'running']),
          ),
        )
        .returning({ id: bookRequestBulkBatches.id });
      if (stopped.length === 0) return false;
      const left = await tx
        .select({ id: bookRequestBulkItems.id, payload: bookRequestBulkItems.payload })
        .from(bookRequestBulkItems)
        .where(and(eq(bookRequestBulkItems.batchId, batchId), eq(bookRequestBulkItems.status, 'queued')));
      for (const item of left) {
        await tx
          .update(bookRequestBulkItems)
          .set({ status: 'done', halves: halvesFor(item.payload), updatedAt: new Date() })
          .where(eq(bookRequestBulkItems.id, item.id));
      }
      return true;
    });
  }
}
