import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, exists, inArray, isNotNull, isNull, min, notInArray, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { BookRequestMediaKind, BulkRequestAction, BulkRequestHalfResult, BulkRequestItemPayload, BulkSkipReason } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { bookRequestBulkBatches, bookRequestBulkItems } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export type BulkBatchRow = typeof bookRequestBulkBatches.$inferSelect;
export type BulkItemRow = typeof bookRequestBulkItems.$inferSelect;

@Injectable()
export class BookRequestBulkRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** `outageSince` is the queue's running outage clock, so a batch made during an outage waits no longer than the others. */
  async createBatch(userId: number, action: BulkRequestAction, items: BulkRequestItemPayload[], outageSince: Date | null = null): Promise<number> {
    return this.db.transaction(async (tx) => {
      const [batch] = await tx.insert(bookRequestBulkBatches).values({ userId, action, outageSince }).returning({ id: bookRequestBulkBatches.id });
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
   * The next item to work on: one left running by a restart first, then, among batches that have
   * not stopped, the earliest position of any batch (oldest batch first on a tie), so batches take
   * turns and one long batch never holds a short one back until it ends. Items in `aside` are passed over.
   */
  async nextItem(aside: readonly number[] = []): Promise<{ item: BulkItemRow; batch: BulkBatchRow } | null> {
    const [row] = await this.db
      .select({ item: bookRequestBulkItems, batch: bookRequestBulkBatches })
      .from(bookRequestBulkItems)
      .innerJoin(bookRequestBulkBatches, eq(bookRequestBulkBatches.id, bookRequestBulkItems.batchId))
      .where(
        and(
          inArray(bookRequestBulkItems.status, ['running', 'queued']),
          sql`${bookRequestBulkBatches.stoppedReason} is null`,
          aside.length > 0 ? notInArray(bookRequestBulkItems.id, [...aside]) : undefined,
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

  /** The requests this item itself made, oldest first, whether or not their answer ever arrived. */
  async findItemRequests(itemId: number): Promise<{ id: number; mediaKind: BookRequestMediaKind }[]> {
    const rows = await this.db
      .select({ id: schema.bookRequests.id, mediaKind: schema.bookRequests.mediaKind })
      .from(schema.bookRequests)
      .where(eq(schema.bookRequests.bulkItemId, itemId))
      .orderBy(asc(schema.bookRequests.id));
    return rows.map((row) => ({ id: row.id, mediaKind: row.mediaKind as BookRequestMediaKind }));
  }

  /** When the outage the queue is waiting out began, as its open batches hold it. Null when none is open or none waits. */
  async findOutageSince(): Promise<Date | null> {
    const [row] = await this.db
      .select({ since: min(bookRequestBulkBatches.outageSince) })
      .from(bookRequestBulkBatches)
      .where(this.isOpen());
    return row?.since ?? null;
  }

  /** Puts the queue's outage clock on every open batch, so it outlives whichever of them ends first. */
  async markOutage(since: Date): Promise<void> {
    await this.db.update(bookRequestBulkBatches).set({ outageSince: since }).where(this.isOpen());
  }

  async clearOutage(): Promise<void> {
    await this.db.update(bookRequestBulkBatches).set({ outageSince: null }).where(isNotNull(bookRequestBulkBatches.outageSince));
  }

  /** A batch that was not stopped and still has a book to ask for. */
  private isOpen() {
    return and(
      isNull(bookRequestBulkBatches.stoppedReason),
      exists(
        this.db
          .select({ id: bookRequestBulkItems.id })
          .from(bookRequestBulkItems)
          .where(and(eq(bookRequestBulkItems.batchId, bookRequestBulkBatches.id), inArray(bookRequestBulkItems.status, ['running', 'queued']))),
      ),
    );
  }

  async markRunning(itemId: number): Promise<void> {
    await this.db.update(bookRequestBulkItems).set({ status: 'running', updatedAt: new Date() }).where(eq(bookRequestBulkItems.id, itemId));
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

  /** How many of the batch's items are still queued or running, and why it stopped early if it did. */
  async batchProgress(batchId: number): Promise<{ open: number; stoppedReason: BulkSkipReason | null }> {
    const [row] = await this.db
      .select({
        open: sql<number>`count(${bookRequestBulkItems.id}) filter (where ${bookRequestBulkItems.status} in ('queued', 'running'))::int`,
        stoppedReason: bookRequestBulkBatches.stoppedReason,
      })
      .from(bookRequestBulkBatches)
      .leftJoin(bookRequestBulkItems, eq(bookRequestBulkItems.batchId, bookRequestBulkBatches.id))
      .where(eq(bookRequestBulkBatches.id, batchId))
      .groupBy(bookRequestBulkBatches.id);
    return { open: row?.open ?? 0, stoppedReason: (row?.stoppedReason as BulkSkipReason | null) ?? null };
  }

  /** Ends a batch early: its queued items are closed with the same reason on each half. */
  async stopBatch(batchId: number, reason: BulkSkipReason, halvesFor: (payload: BulkRequestItemPayload) => BulkRequestHalfResult[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.update(bookRequestBulkBatches).set({ stoppedReason: reason }).where(eq(bookRequestBulkBatches.id, batchId));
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
    });
  }
}
