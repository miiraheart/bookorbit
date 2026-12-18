import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { goodreadsPace } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

/** Where the shared Goodreads pause outlives the process. */
@Injectable()
export class GoodreadsPaceRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async pausedUntil(): Promise<number | null> {
    const [row] = await this.db.select({ pausedUntil: goodreadsPace.pausedUntil }).from(goodreadsPace).limit(1);
    return row ? row.pausedUntil.getTime() : null;
  }

  /** Only ever moves the end later, as the pause in memory does. */
  async extendPause(until: number): Promise<void> {
    const at = new Date(until);
    await this.db
      .insert(goodreadsPace)
      .values({ id: 1, pausedUntil: at, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: goodreadsPace.id,
        set: { pausedUntil: sql`greatest(${goodreadsPace.pausedUntil}, excluded.paused_until)`, updatedAt: sql`now()` },
      });
  }
}
