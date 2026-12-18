import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, lte } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { watchOverlayTickets } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

@Injectable()
export class WatchOverlayTicketsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Stores the hrefs of a new ticket, and drops the tickets that have expired, so the table holds only live ones. */
  async create(values: { userId: number; bookId: number; fileId: number; hrefs: string[]; expiresAt: Date }, now: Date): Promise<number> {
    await this.db.delete(watchOverlayTickets).where(lte(watchOverlayTickets.expiresAt, now));
    const [row] = await this.db.insert(watchOverlayTickets).values(values).returning({ id: watchOverlayTickets.id });
    return row!.id;
  }

  /** The hrefs of a live ticket of this user; null once it expired or for anyone else's. */
  async hrefs(id: number, userId: number, now: Date): Promise<string[] | null> {
    const [row] = await this.db
      .select({ hrefs: watchOverlayTickets.hrefs })
      .from(watchOverlayTickets)
      .where(and(eq(watchOverlayTickets.id, id), eq(watchOverlayTickets.userId, userId), gt(watchOverlayTickets.expiresAt, now)));
    return row?.hrefs ?? null;
  }
}
