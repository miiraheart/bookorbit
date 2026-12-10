import { Inject, Injectable } from '@nestjs/common';
import { and, asc, gte, inArray, lt } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { discoverChartSnapshots } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export interface ChartSnapshotRow {
  feedKey: string;
  chartDate: string;
  itemId: number;
  rank: number;
}

/** The nightly rankings of the chart feeds, read for the month and year standings and the movement arrows. */
@Injectable()
export class DiscoverHistoryRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Every kept night of these feeds from `fromDate` (inclusive, `YYYY-MM-DD`) on. */
  async snapshots(feedKeys: readonly string[], fromDate: string): Promise<ChartSnapshotRow[]> {
    if (feedKeys.length === 0) return [];
    return this.db
      .select({
        feedKey: discoverChartSnapshots.feedKey,
        chartDate: discoverChartSnapshots.chartDate,
        itemId: discoverChartSnapshots.itemId,
        rank: discoverChartSnapshots.rank,
      })
      .from(discoverChartSnapshots)
      .where(and(inArray(discoverChartSnapshots.feedKey, [...feedKeys]), gte(discoverChartSnapshots.chartDate, fromDate)))
      .orderBy(asc(discoverChartSnapshots.chartDate), asc(discoverChartSnapshots.rank));
  }

  /** Drops nights older than `beforeDate`; the standings never look that far back. */
  async prune(beforeDate: string): Promise<number> {
    const rows = await this.db
      .delete(discoverChartSnapshots)
      .where(lt(discoverChartSnapshots.chartDate, beforeDate))
      .returning({ id: discoverChartSnapshots.id });
    return rows.length;
  }
}
