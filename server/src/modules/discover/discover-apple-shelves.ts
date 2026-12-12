import type { DiscoverPeriod, DiscoverTabKey } from '@bookorbit/types';

import { appleFeedKey } from './discover-apple.config';
import { feedRows, OFFSET_DAYS, previousNeed, standingNeeds } from './discover-chart-shelves';
import { chartRanking, historyKey, historyStanding, mergeChart, nightsLeft, type HistoryNeed, type Ranking } from './discover-rankings';
import type { ShelfInput } from './discover-shelf-input';
import { DISCOVER_SHELF_LIMITS } from './discover-sources.config';

/** The kept Apple nights a tab's French top 10s read: last week's chart for arrows, and the month and year standings. */
export function appleHistoryNeeds(tab: DiscoverTabKey, today: string): HistoryNeed[] {
  const feeds = [appleFeedKey(tab)];
  return [previousNeed(feeds, today, OFFSET_DAYS.week), ...standingNeeds(feeds, today, 'month'), ...standingNeeds(feeds, today, 'year')];
}

/**
 * A French top 10 from Apple Books France: this week is tonight's chart for the tab, arrows against a
 * week ago; month and year add up the kept nights. Until enough nights are kept, month and year hold no
 * books (they would only repeat this week) and say in how many nights they start.
 */
export function appleRanking(input: ShelfInput, period: DiscoverPeriod): Ranking {
  const feeds = [appleFeedKey(input.tab)];
  const tonight = (key: string, params: Record<string, string> = {}) => {
    const previous = input.history.previous.get(historyKey(previousNeed(feeds, input.today, OFFSET_DAYS.week)));
    return chartRanking(mergeChart(feedRows(input, feeds)), previous, { key, params: { period, ...params } }, DISCOVER_SHELF_LIMITS.grid);
  };
  if (period === 'week') return tonight('appleChart');
  const [now, earlier] = standingNeeds(feeds, input.today, period).map((need) => input.history.standings.get(historyKey(need)));
  const standing = historyStanding(now, earlier, input.today, period, DISCOVER_SHELF_LIMITS.grid);
  if (standing) return { ...standing, basis: { key: 'appleNightly', params: { ...standing.basis.params, period } } };
  return { ids: [], basis: { key: 'appleSoFar', params: { period } }, comparedWith: null, nightsLeft: nightsLeft(now, period) };
}
