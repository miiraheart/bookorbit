import type { DiscoverBasis, DiscoverGenreTab, DiscoverPeriod, DiscoverShelfKey } from '@bookorbit/types';

import { siteChartPicks } from './discover-chart-shelves';
import { FRENCH_PRIZE_FEED_KEYS } from './discover-french.config';
import { isGenreTab, uniquePicks, type ShelfDraft, type ShelfInput, type ShelfPick } from './discover-shelf-input';

/** The sections every tab keeps in every language: when they have nothing of their own, they say so and show the next best thing. */
export const CORE_SHELVES: readonly DiscoverShelfKey[] = ['top-week', 'top-month', 'top-year', 'new-releases', 'award-winners', 'public-lists'];

const MIN_BOOKS = 4;
const PERIOD: Partial<Record<DiscoverShelfKey, DiscoverPeriod>> = { 'top-week': 'week', 'top-month': 'month', 'top-year': 'year' };

function size(shelf: ShelfDraft): number {
  return shelf.shape === 'lists' ? shelf.lists.length : shelf.picks.length;
}

/** A row keeps the few books of its own first, then the next best source's, each book once. */
function after(own: readonly ShelfPick[], more: readonly ShelfPick[]): ShelfPick[] {
  const seen = new Set(own.map((p) => p.item.id));
  return [...own, ...more.filter((p) => !seen.has(p.item.id))];
}

/** French prize winners, newest first: the genre's when it has some, else every genre's. */
export function frenchWinners(input: ShelfInput, genre: DiscoverGenreTab | null): ShelfPick[] {
  const winners = input.entries
    .filter((entry) => FRENCH_PRIZE_FEED_KEYS.has(entry.feedKey) && entry.awardRole === 'winner' && (!genre || entry.tab === genre))
    .sort((a, b) => (b.awardYear ?? 0) - (a.awardYear ?? 0) || a.feedKey.localeCompare(b.feedKey) || a.rank - b.rank);
  return uniquePicks(winners, 'all');
}

function winnersFallback(input: ShelfInput, genre: DiscoverGenreTab | null): { picks: ShelfPick[]; basis: DiscoverBasis } {
  const own = genre ? frenchWinners(input, genre) : [];
  const picks = own.length >= MIN_BOOKS ? own : frenchWinners(input, null);
  return { picks, basis: { key: 'frenchPrizes', params: {} } };
}

/**
 * A core shelf with fewer than four books for this language and genre: the notice says what is missing
 * (the client words it), and the picks come from the next best source in that language. In French, new
 * releases and lists have no next best source of their own: they keep only the notice, rather than repeat
 * the prize winners. A shelf with no
 * next best source keeps its notice and stays on the page, never vanishing silently.
 */
export function withFallback(input: ShelfInput, shelf: ShelfDraft): ShelfDraft {
  if (size(shelf) >= MIN_BOOKS || shelf.notice?.key === 'rankingStarts') return shelf;
  if (shelf.key === 'new-releases' && input.lang === 'fr' && size(shelf) > 0) return shelf;
  const genre = isGenreTab(input.tab) ? input.tab : null;
  const params = { lang: input.lang, genre: genre ?? 'all' };
  const period = PERIOD[shelf.key];
  if (period) {
    if (!genre && input.lang !== 'fr') return { ...shelf, notice: { key: 'noChart', params: { ...params, period } } };
    const site = siteChartPicks(input, period);
    return {
      ...shelf,
      notice: { key: genre ? 'noGenreChart' : 'noChart', params: { ...params, period } },
      basis: site.basis,
      picks: site.picks.map((p, index) => ({ ...p, rank: index + 1 })),
    };
  }
  if (shelf.key === 'award-winners') {
    if (input.lang !== 'fr') return { ...shelf, notice: { key: 'noPrize', params } };
    const fallback = winnersFallback(input, null);
    return {
      ...shelf,
      notice: { key: 'noGenrePrize', params },
      picks: after(shelf.picks, fallback.picks),
      basis: shelf.picks.length ? shelf.basis : fallback.basis,
    };
  }
  if (input.lang !== 'fr') return { ...shelf, notice: { key: shelf.key === 'public-lists' ? 'noLists' : 'noNew', params } };
  if (shelf.key === 'public-lists') return { ...shelf, shape: 'row', lists: [], picks: [], notice: { key: 'noFrenchLists', params } };
  return { ...shelf, notice: { key: 'noFrenchNew', params } };
}

/**
 * Fallback rows never repeat the page: a book already on a shelf of its own, or on an earlier fallback,
 * leaves the later fallback, which keeps its notice even when nothing is left.
 */
export function withoutRepeats(shelves: readonly ShelfDraft[]): ShelfDraft[] {
  const own = new Set(
    shelves
      .filter((shelf) => !shelf.notice)
      .flatMap((shelf) => [...shelf.picks, ...shelf.columns.flatMap((column) => column.picks)].map((p) => p.item.id)),
  );
  return shelves.map((shelf) => {
    if (!shelf.notice) return shelf;
    const picks = shelf.picks.filter((p) => !own.has(p.item.id));
    for (const p of picks) own.add(p.item.id);
    return { ...shelf, picks: picks.map((p, index) => (p.rank === null ? p : { ...p, rank: index + 1 })) };
  });
}
