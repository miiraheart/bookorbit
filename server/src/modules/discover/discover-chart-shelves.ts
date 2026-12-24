import type { DiscoverBasis, DiscoverChartCountry, DiscoverGenreTab, DiscoverPeriod, DiscoverTabKey } from '@bookorbit/types';

import { TRENDING_GENRES } from './discover.config';
import { trendingFeedKey } from './discover-feeds';
import {
  chartRanking,
  historyKey,
  historyStanding,
  mergeChart,
  shiftDate,
  standingWindows,
  type HistoryNeed,
  type Ranking,
} from './discover-rankings';
import { draft, isGenreTab, pick, speaks, type ShelfColumnDraft, type ShelfDraft, type ShelfInput, type ShelfPick } from './discover-shelf-input';
import { appleHistoryNeeds, appleRanking } from './discover-apple-shelves';
import { chartFeedKey, popularFeedKey } from './discover-source-feeds';
import { DISCOVER_SHELF_LIMITS, GENRE_SOURCES } from './discover-sources.config';

export const OFFSET_DAYS: Record<DiscoverPeriod, number> = { week: 7, month: 30, year: 30 };
const SHELF_KEY = { week: 'top-week', month: 'top-month', year: 'top-year' } as const;

function genreWeekFeeds(tab: DiscoverGenreTab): string[] {
  return TRENDING_GENRES.filter((genre) => genre.tab === tab).map((genre) => trendingFeedKey(genre.slug));
}

export function feedRows(input: ShelfInput, feedKeys: readonly string[]) {
  const keys = new Set(feedKeys);
  return input.entries
    .filter((entry) => keys.has(entry.feedKey))
    .map((entry) => ({ itemId: entry.item.id, rank: entry.rank, feedKey: entry.feedKey }));
}

export function previousNeed(feedKeys: readonly string[], today: string, offsetDays: number): HistoryNeed {
  return { kind: 'previous', feedKeys, onOrBefore: shiftDate(today, -offsetDays) };
}

export function standingNeeds(feedKeys: readonly string[], today: string, period: 'month' | 'year'): [HistoryNeed, HistoryNeed] {
  const windows = standingWindows(today, period);
  return [
    { kind: 'standing', feedKeys, ...windows.now },
    { kind: 'standing', feedKeys, ...windows.earlier },
  ];
}

const siteFeeds = (country: DiscoverChartCountry, period: DiscoverPeriod) => [chartFeedKey(country, period)];

/** Everything a tab's chart shelves read from the kept nights: earlier nights for arrows, standings for a genre's month and year. */
export function historyNeeds(tab: DiscoverTabKey, today: string): HistoryNeed[] {
  const needs: HistoryNeed[] = [];
  for (const country of ['all', 'fr'] as const) {
    for (const period of ['week', 'month', 'year'] as const) needs.push(previousNeed(siteFeeds(country, period), today, OFFSET_DAYS[period]));
  }
  needs.push(...appleHistoryNeeds(tab, today));
  if (tab !== 'all') {
    const feeds = genreWeekFeeds(tab);
    needs.push(previousNeed(feeds, today, OFFSET_DAYS.week), ...standingNeeds(feeds, today, 'month'), ...standingNeeds(feeds, today, 'year'));
  }
  return needs;
}

/** Ranked ids to picks: books in the language (hidden ones are already gone), numbered again in order, with their arrow. */
export function toPicks(input: ShelfInput, ranking: Ranking, genre: DiscoverGenreTab | null = null): ShelfPick[] {
  const picks: ShelfPick[] = [];
  for (const ranked of ranking.ids) {
    const item = input.items.get(ranked.itemId);
    if (!item || !speaks(item, input.lang) || (genre && !item.genreTabs.includes(genre))) continue;
    picks.push({ ...pick(item, null, picks.length + 1), movement: ranked.movement });
  }
  return picks;
}

/** A site-wide chart as it stands tonight, arrows against the kept night one period earlier. */
function siteChart(input: ShelfInput, country: DiscoverChartCountry, period: DiscoverPeriod): Ranking {
  const key = chartFeedKey(country, period);
  const basis: DiscoverBasis = { key: 'goodreadsChart', params: { period, country } };
  const previous = input.history.previous.get(historyKey(previousNeed([key], input.today, OFFSET_DAYS[period])));
  return chartRanking(mergeChart(feedRows(input, [key])), previous, basis, DISCOVER_SHELF_LIMITS.grid);
}

/**
 * Before a genre has enough nights of its own: this month's or year's site-wide most read that carry the
 * genre, topped up with the genre's all-time popular shelf. No arrows: there is no earlier ranking.
 */
function seededStanding(input: ShelfInput, tab: DiscoverGenreTab, period: 'month' | 'year'): Ranking {
  const fromChart = mergeChart(feedRows(input, [chartFeedKey('all', period)])).filter((id) => input.items.get(id)?.genreTabs.includes(tab));
  const slug = GENRE_SOURCES.find((source) => source.tab === tab)?.slug;
  const shelf = slug ? mergeChart(feedRows(input, [popularFeedKey(slug)])) : [];
  const toppedUp = fromChart.length < DISCOVER_SHELF_LIMITS.ranking;
  const ids = [...new Set(toppedUp ? [...fromChart, ...shelf] : fromChart)].slice(0, DISCOVER_SHELF_LIMITS.grid);
  return {
    ids: ids.map((itemId, index) => ({ itemId, rank: index + 1, movement: null })),
    basis: { key: toppedUp ? 'globalFilteredShelf' : 'globalFiltered', params: { period } },
    comparedWith: null,
  };
}

function genreRanking(input: ShelfInput, tab: DiscoverGenreTab, period: DiscoverPeriod): Ranking {
  const feeds = genreWeekFeeds(tab);
  if (period === 'week') {
    const basis: DiscoverBasis = { key: 'goodreadsGenreWeek', params: {} };
    const previous = input.history.previous.get(historyKey(previousNeed(feeds, input.today, OFFSET_DAYS.week)));
    return chartRanking(mergeChart(feedRows(input, feeds)), previous, basis, DISCOVER_SHELF_LIMITS.grid);
  }
  const [now, earlier] = standingNeeds(feeds, input.today, period).map((need) => input.history.standings.get(historyKey(need)));
  return historyStanding(now, earlier, input.today, period, DISCOVER_SHELF_LIMITS.grid) ?? seededStanding(input, tab, period);
}

/** A month or year ranking with no books of its own yet: one line saying when it starts, never a repeat of the week. */
export function pendingRanking(key: ShelfDraft['key'], period: DiscoverPeriod, nightsLeft: number | null): ShelfDraft {
  return draft(key, 'ranking', null, [], { notice: { key: 'rankingStarts', params: { period, nights: nightsLeft ?? 0 } } });
}

/**
 * Top 10 this week, month or year. In French, Apple Books France's chart for the tab and its kept nights.
 * Otherwise the All tab reads Goodreads' charts, and a genre tab its own weekly chart and history.
 */
export function topShelf(input: ShelfInput, period: DiscoverPeriod): ShelfDraft {
  if (input.lang === 'fr') {
    const ranking = appleRanking(input, period);
    if (ranking.nightsLeft !== undefined) return pendingRanking(SHELF_KEY[period], period, ranking.nightsLeft);
    return draft(SHELF_KEY[period], 'ranking', ranking.basis, toPicks(input, ranking), { comparedWith: ranking.comparedWith });
  }
  const ranking = isGenreTab(input.tab) ? genreRanking(input, input.tab, period) : siteChart(input, 'all', period);
  return draft(SHELF_KEY[period], 'ranking', ranking.basis, toPicks(input, ranking), { comparedWith: ranking.comparedWith });
}

/**
 * The next best chart when a tab has none of its own. In French: Apple Books France's whole-store chart
 * for a genre tab, and Goodreads' France chart (French editions only) for the All tab. Otherwise the
 * site-wide chart.
 */
export function siteChartPicks(input: ShelfInput, period: DiscoverPeriod): { basis: DiscoverBasis; picks: ShelfPick[] } {
  const ranking =
    input.lang !== 'fr'
      ? siteChart(input, 'all', period)
      : isGenreTab(input.tab)
        ? appleRanking({ ...input, tab: 'all' }, period)
        : siteChart(input, 'fr', period);
  return { basis: ranking.basis, picks: toPicks(input, ranking) };
}

/**
 * Most read in France, week, month and year, on the All tab and whenever French is chosen; a genre tab
 * keeps the books carrying its genre. Left out where the top 10s above already are these charts.
 */
export function franceShelf(input: ShelfInput): ShelfDraft | null {
  if (input.lang === 'en' || (input.tab !== 'all' && input.lang !== 'fr') || (input.tab === 'all' && input.lang === 'fr')) return null;
  const genre = isGenreTab(input.tab) ? input.tab : null;
  const full = (['week', 'month', 'year'] as const).map((period) => {
    const ranking = siteChart(input, 'fr', period);
    return { period, basis: ranking.basis, picks: toPicks(input, ranking, genre), comparedWith: ranking.comparedWith };
  });
  const columns: ShelfColumnDraft[] = full.map(({ period, basis, picks, comparedWith }) => ({
    period,
    basis,
    comparedWith,
    picks: picks.slice(0, DISCOVER_SHELF_LIMITS.ranking),
  }));
  return draft('france', 'compact', full[0].basis, full[0].picks, { columns, comparedWith: full[0].comparedWith });
}
