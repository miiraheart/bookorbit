import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { seriesReadingOrders, seriesVolumeReads } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export type ReadingOrderRow = typeof seriesReadingOrders.$inferSelect;

/** Saved reading orders, and volumes marked read that are not in the library. */
@Injectable()
export class SeriesOrdersRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  list(userId: number, seriesId: number): Promise<ReadingOrderRow[]> {
    return this.db
      .select()
      .from(seriesReadingOrders)
      .where(and(eq(seriesReadingOrders.userId, userId), eq(seriesReadingOrders.seriesId, seriesId)))
      .orderBy(asc(seriesReadingOrders.id));
  }

  async find(userId: number, orderId: number): Promise<ReadingOrderRow | null> {
    const [row] = await this.db
      .select()
      .from(seriesReadingOrders)
      .where(and(eq(seriesReadingOrders.userId, userId), eq(seriesReadingOrders.id, orderId)));
    return row ?? null;
  }

  async create(userId: number, seriesId: number, name: string, volumeIds: number[]): Promise<number> {
    const [row] = await this.db.insert(seriesReadingOrders).values({ userId, seriesId, name, volumeIds }).returning({ id: seriesReadingOrders.id });
    return row!.id;
  }

  async update(orderId: number, patch: { name?: string; volumeIds?: number[] }): Promise<void> {
    await this.db
      .update(seriesReadingOrders)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(seriesReadingOrders.id, orderId));
  }

  async remove(orderId: number): Promise<void> {
    await this.db.delete(seriesReadingOrders).where(eq(seriesReadingOrders.id, orderId));
  }

  async readVolumes(userId: number, volumeIds: number[]): Promise<Set<number>> {
    if (volumeIds.length === 0) return new Set();
    const rows = await this.db
      .select({ volumeId: seriesVolumeReads.volumeId })
      .from(seriesVolumeReads)
      .where(and(eq(seriesVolumeReads.userId, userId), inArray(seriesVolumeReads.volumeId, volumeIds)));
    return new Set(rows.map((row) => row.volumeId));
  }

  async markVolumesRead(userId: number, volumeIds: number[], read: boolean): Promise<void> {
    if (volumeIds.length === 0) return;
    if (read) {
      await this.db
        .insert(seriesVolumeReads)
        .values(volumeIds.map((volumeId) => ({ userId, volumeId })))
        .onConflictDoNothing();
    } else {
      await this.db.delete(seriesVolumeReads).where(and(eq(seriesVolumeReads.userId, userId), inArray(seriesVolumeReads.volumeId, volumeIds)));
    }
  }
}
