import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { discoverChartSnapshots, discoverItems } from '../../db/schema';
import { mergeChart, type ChartHistory, type HistoryNeed, historyKey, type NightOrder, type Standing } from './discover-rankings';

type Db = NodePgDatabase<typeof schema>;

/**
 * The nightly rankings of the chart feeds. Pages never read them whole: they ask for one earlier night
 * (a chart's worth of rows) or for a standing the database sums up (a bounded top list and a night count).
 */
@Injectable()
export class DiscoverHistoryRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** The latest kept night on or before `onOrBefore` of these feeds, read as one chart. */
  async previousNight(feedKeys: readonly string[], onOrBefore: string): Promise<NightOrder> {
    if (feedKeys.length === 0) return { night: null, ids: [] };
    const feeds = inArray(discoverChartSnapshots.feedKey, [...feedKeys]);
    const [latest] = await this.db
      .select({ night: discoverChartSnapshots.chartDate })
      .from(discoverChartSnapshots)
      .where(and(feeds, lte(discoverChartSnapshots.chartDate, onOrBefore)))
      .orderBy(desc(discoverChartSnapshots.chartDate))
      .limit(1);
    if (!latest) return { night: null, ids: [] };
    const rows = await this.db
      .select({ feedKey: discoverChartSnapshots.feedKey, itemId: discoverChartSnapshots.itemId, rank: discoverChartSnapshots.rank })
      .from(discoverChartSnapshots)
      .where(and(feeds, eq(discoverChartSnapshots.chartDate, latest.night)))
      .orderBy(asc(discoverChartSnapshots.rank));
    return { night: latest.night, ids: mergeChart(rows) };
  }

  /**
   * Points over the nights in `[from, to]` (a chart's top place scores 50, its 50th place 1), best first,
   * a tie going to the book more people rated; at most `limit` books, and how many nights the window holds.
   */
  async standing(feedKeys: readonly string[], from: string, to: string, limit: number): Promise<Standing> {
    if (feedKeys.length === 0) return { ids: [], nights: 0, firstNight: null };
    const window = and(
      inArray(discoverChartSnapshots.feedKey, [...feedKeys]),
      gte(discoverChartSnapshots.chartDate, from),
      lte(discoverChartSnapshots.chartDate, to),
    );
    const points = sql<number>`sum(greatest(1, 51 - ${discoverChartSnapshots.rank}))`;
    const [top, [span]] = await Promise.all([
      this.db
        .select({ itemId: discoverChartSnapshots.itemId })
        .from(discoverChartSnapshots)
        .innerJoin(discoverItems, eq(discoverItems.id, discoverChartSnapshots.itemId))
        .where(window)
        .groupBy(discoverChartSnapshots.itemId, discoverItems.ratingsCount)
        .orderBy(desc(points), sql`coalesce(${discoverItems.ratingsCount}, 0) desc`, asc(discoverChartSnapshots.itemId))
        .limit(limit),
      this.db
        .select({
          nights: sql<number>`count(distinct ${discoverChartSnapshots.chartDate})::int`,
          firstNight: sql<string | null>`min(${discoverChartSnapshots.chartDate})::text`,
        })
        .from(discoverChartSnapshots)
        .where(window),
    ]);
    return { ids: top.map((row) => row.itemId), nights: span?.nights ?? 0, firstNight: span?.firstNight ?? null };
  }

  /** Answers every need of one page, each a small query. */
  async load(needs: readonly HistoryNeed[], limit: number): Promise<ChartHistory> {
    const previous = new Map<string, NightOrder>();
    const standings = new Map<string, Standing>();
    await Promise.all(
      needs.map(async (need) => {
        if (need.kind === 'previous') previous.set(historyKey(need), await this.previousNight(need.feedKeys, need.onOrBefore));
        else standings.set(historyKey(need), await this.standing(need.feedKeys, need.from, need.to, limit));
      }),
    );
    return { previous, standings };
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
