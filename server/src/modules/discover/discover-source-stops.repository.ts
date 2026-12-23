import { Inject, Injectable } from '@nestjs/common';
import { and, desc, gt, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { discoverSourceStops, type DiscoverSourceStop } from '../../db/schema';
import { afterPosition, keysetOrder, microseconds, type JobKey, type JobPosition, type KeysetColumns } from '../jobs/job-keyset';

type Db = NodePgDatabase<typeof schema>;

export type NewDiscoverSourceStop = Omit<typeof discoverSourceStops.$inferInsert, 'id'>;

export type DiscoverStopPageRow = DiscoverSourceStop & { key: JobKey };

export interface DiscoverStopPageQuery {
  now: Date;
  after: JobPosition | null;
  typeIndex: number;
  limit: number;
}

/** The band every type shares for paused work in the queue (0 running, 1 queued, 2 paused). */
const PAUSED_BAND = 2;

@Injectable()
export class DiscoverSourceStopsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async insert(stop: NewDiscoverSourceStop): Promise<DiscoverSourceStop> {
    const [row] = await this.db.insert(discoverSourceStops).values(stop).returning();
    return row!;
  }

  /** The stop still running for each stopped source (the one that lasts longest when two overlap). */
  async active(now: Date): Promise<DiscoverSourceStop[]> {
    return await this.db
      .selectDistinctOn([discoverSourceStops.source])
      .from(discoverSourceStops)
      .where(gt(discoverSourceStops.until, now))
      .orderBy(discoverSourceStops.source, desc(discoverSourceStops.until));
  }

  async countActive(now: Date): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(discoverSourceStops)
      .where(gt(discoverSourceStops.until, now));
    return row?.count ?? 0;
  }

  /** Stops still running, in the queue's paused band, the oldest stop first. */
  async pageActive(query: DiscoverStopPageQuery): Promise<DiscoverStopPageRow[]> {
    const columns: KeysetColumns = {
      // Casts, not bare numbers: ORDER BY reads a bare integer as a column position.
      prefix: [
        { kind: 'number', expr: sql`${PAUSED_BAND}::int` },
        { kind: 'number', expr: sql`0::int` },
      ],
      suffix: [{ kind: 'time', expr: sql`${discoverSourceStops.stoppedAt}` }],
      id: { kind: 'number', expr: sql`${discoverSourceStops.id}` },
    };
    const rows = await this.db
      .select({ stop: discoverSourceStops, at: microseconds(sql`${discoverSourceStops.stoppedAt}`) })
      .from(discoverSourceStops)
      .where(and(gt(discoverSourceStops.until, query.now), query.after ? afterPosition(columns, 'queue', query.after, query.typeIndex) : undefined))
      .orderBy(...keysetOrder(columns, 'queue'))
      .limit(query.limit);
    return rows.map(({ stop, at }) => ({ ...stop, key: { prefix: [PAUSED_BAND, 0], suffix: [at], id: stop.id } }));
  }
}
