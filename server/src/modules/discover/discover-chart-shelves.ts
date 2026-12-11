import type { DiscoverBasis, DiscoverChartCountry, DiscoverGenreTab, DiscoverPeriod } from '@bookorbit/types';

import { TRENDING_GENRES } from './discover.config';
import { trendingFeedKey } from './discover-feeds';
import { chartRanking, historyStanding, mergeChart, type Ranking } from './discover-rankings';
import { draft, isGenreTab, pick, speaks, type ShelfColumnDraft, type ShelfDraft, type ShelfInput, type ShelfPick } from './discover-shelf-input';
import { chartFeedKey, popularFeedKey } from './discover-source-feeds';
import { DISCOVER_SHELF_LIMITS, GENRE_SOURCES } from './discover-sources.config';

const OFFSET_DAYS: Record<DiscoverPeriod, number> = { week: 7, month: 30, year: 30 };
const SHELF_KEY = { week: 'top-week', month: 'top-month', year: 'top-year' } as const;

function genreWeekFeeds(tab: DiscoverGenreTab): string[] {
  return TRENDING_GENRES.filter((genre) => genre.tab === tab).map((genre) => trendingFeedKey(genre.slug));
}

function feedRows(input: ShelfInput, feedKeys: readonly string[]) {
  const keys = new Set(feedKeys);
  return input.entries
    .filter((entry) => keys.has(entry.feedKey))
    .map((entry) => ({ itemId: entry.item.id, rank: entry.rank, feedKey: entry.feedKey }));
}

function history(input: ShelfInput, feedKeys: readonly string[]) {
  const keys = new Set(feedKeys);
  return input.history.filter((row) => keys.has(row.feedKey));
}

/** Ranked ids to picks: books in the language, with their place and arrow, as many as the grid shows. */
function toPicks(input: ShelfInput, ranking: Ranking, genre: DiscoverGenreTab | null = null): ShelfPick[] {
  const picks: ShelfPick[] = [];
  for (const ranked of ranking.ids) {
    const item = input.items.get(ranked.itemId);
    if (!item || !speaks(item, input.lang) || (genre && !item.genreTabs.includes(genre))) continue;
    picks.push({ ...pick(item, null, ranked.rank), movement: ranked.movement });
  }
  return picks;
}

/** A site-wide chart as it stands tonight, arrows against the kept night one period earlier. */
function siteChart(input: ShelfInput, country: DiscoverChartCountry, period: DiscoverPeriod): Ranking {
  const key = chartFeedKey(country, period);
  const basis: DiscoverBasis = { key: 'goodreadsChart', params: { period, country } };
  return chartRanking(mergeChart(feedRows(input, [key])), history(input, [key]), input.today, OFFSET_DAYS[period], basis, DISCOVER_SHELF_LIMITS.grid);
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
    return chartRanking(mergeChart(feedRows(input, feeds)), history(input, feeds), input.today, 7, basis, DISCOVER_SHELF_LIMITS.grid);
  }
  const ratings = (itemId: number) => input.items.get(itemId)?.ratingsCount ?? 0;
  return historyStanding(history(input, feeds), input.today, period, ratings, DISCOVER_SHELF_LIMITS.grid) ?? seededStanding(input, tab, period);
}

/** Top 10 this week, month or year. The All tab reads Goodreads' charts (France's in French); a genre tab its own. */
export function topShelf(input: ShelfInput, period: DiscoverPeriod): ShelfDraft {
  const ranking = isGenreTab(input.tab) ? genreRanking(input, input.tab, period) : siteChart(input, input.lang === 'fr' ? 'fr' : 'all', period);
  return draft(SHELF_KEY[period], 'ranking', ranking.basis, toPicks(input, ranking), { comparedWith: ranking.comparedWith });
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
    return { period, basis: ranking.basis, picks: toPicks({ ...input, lang: 'all' }, ranking, genre), comparedWith: ranking.comparedWith };
  });
  const columns: ShelfColumnDraft[] = full.map(({ period, basis, picks, comparedWith }) => ({
    period,
    basis,
    comparedWith,
    picks: picks.slice(0, DISCOVER_SHELF_LIMITS.ranking),
  }));
  return draft('france', 'compact', full[0].basis, full[0].picks, { columns, comparedWith: full[0].comparedWith });
}
