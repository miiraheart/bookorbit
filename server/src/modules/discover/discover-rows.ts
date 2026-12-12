import {
  DISCOVER_ITEM_SOURCE,
  type DiscoverAppearance,
  type DiscoverChartCountry,
  type DiscoverHoldings,
  type DiscoverItem,
  type DiscoverPeriod,
  type DiscoverTabKey,
  type GoodreadsRequests,
} from '@bookorbit/types';

import { newestRequest } from '../goodreads/goodreads-requests';
import { awardKeyOf } from './discover-feeds';
import type { ShelfPick } from './discover-shelf-input';
import { localCover } from './discover-covers';
import { DISCOVER_SOURCE_TITLE, type StoredDiscoverEntry } from './discover.repository';

/** "Sunrise on the Reaping (The Hunger Games, #0)": Goodreads appends the series, which no library title carries. */
const SERIES_SUFFIX_RE = /\s*\([^()]*\)\s*$/;
const CHART_KEY_RE = /^gr:chart:(all|fr):(week|month|year)$/;
const LIST_KEY_RE = /^gr:list:(\d+)$/;
const DATED_KEY_RE = /^gr:dated:(month|year)$/;

export function bareTitle(title: string): string {
  const bare = title.replace(SERIES_SUFFIX_RE, '').trim();
  return bare || title;
}

const SHELF_ORDER: Record<string, number> = { award: 0, chart: 1, trending: 2, list: 3, new: 4, dated: 5, popular: 6 };

/** One place a book shows up, with the prize, the chart or the list it is. */
export function appearanceOf(entry: StoredDiscoverEntry, listTitles: ReadonlyMap<string, string>): DiscoverAppearance {
  const chart = CHART_KEY_RE.exec(entry.feedKey);
  const listId = LIST_KEY_RE.exec(entry.feedKey)?.[1];
  return {
    shelf: entry.shelf,
    tab: entry.tab as DiscoverTabKey,
    rank: entry.rank,
    award:
      entry.shelf === 'award' && entry.awardName && entry.awardYear !== null
        ? { key: awardKeyOf(entry.feedKey), name: entry.awardName, year: entry.awardYear, role: entry.awardRole ?? 'winner' }
        : null,
    chart: chart ? { country: chart[1] as DiscoverChartCountry, period: chart[2] as DiscoverPeriod } : null,
    list: listId ? { id: listId, title: listTitles.get(listId) ?? '' } : null,
    dated: (DATED_KEY_RE.exec(entry.feedKey)?.[1] as 'month' | 'year' | undefined) ?? null,
  };
}

/** Every place the book shows up apart from the one it is shown for, one per feed: prizes first, newest first, then charts and lists. */
export function otherAppearances(
  itemId: number,
  shownFeedKey: string | null,
  all: readonly StoredDiscoverEntry[],
  listTitles: ReadonlyMap<string, string>,
): DiscoverAppearance[] {
  const seen = new Set<string>(shownFeedKey ? [shownFeedKey] : []);
  const others: DiscoverAppearance[] = [];
  for (const entry of all) {
    if (entry.item.id !== itemId || seen.has(entry.feedKey)) continue;
    seen.add(entry.feedKey);
    others.push(appearanceOf(entry, listTitles));
  }
  return others.sort(
    (a, b) => (SHELF_ORDER[a.shelf] ?? 9) - (SHELF_ORDER[b.shelf] ?? 9) || (b.award?.year ?? 0) - (a.award?.year ?? 0) || a.rank - b.rank,
  );
}

export interface ItemOwnership {
  bookIds: number[];
  /** What the proven copies hold; null when the library has none. */
  holdings: DiscoverHoldings | null;
  /** A library copy of the same title is still being matched to this book. */
  checking: boolean;
  requests: GoodreadsRequests;
}

export function toDiscoverItem(
  shown: ShelfPick,
  others: DiscoverAppearance[],
  owned: ItemOwnership,
  trendingRank: number | null,
  listTitles: ReadonlyMap<string, string>,
  french = false,
): DiscoverItem {
  const { item, entry } = shown;
  const matched = item.source !== DISCOVER_SOURCE_TITLE;
  const frenchEdition = french && item.frTitle ? item : null;
  return {
    key: item.goodreadsId,
    goodreadsId: matched ? item.goodreadsId : null,
    title: frenchEdition?.frTitle ?? item.title,
    authors: item.authors,
    rating: null,
    isbn13: frenchEdition?.frIsbn13 ?? (matched ? null : item.frIsbn13),
    coverUrl: frenchEdition?.frCoverUrl ?? item.coverUrl,
    coverSrc: localCover(frenchEdition?.frCoverUrl ?? item.coverUrl),
    readAt: null,
    shelves: [],
    bookIds: owned.bookIds,
    source: DISCOVER_ITEM_SOURCE,
    firstSeenAt: item.firstSeenAt.toISOString(),
    isNew: false,
    request: newestRequest(owned.requests),
    requests: owned.requests,
    description: item.description,
    avgRating: item.avgRating,
    ratingsCount: item.ratingsCount,
    publishedYear: item.publishedYear,
    language: frenchEdition ? 'fr' : item.language,
    languages: item.languages,
    genreTabs: item.genreTabs,
    trendingRank,
    rank: shown.rank,
    movement: shown.movement,
    votes: entry?.votes ?? null,
    award: entry ? appearanceOf(entry, listTitles).award : null,
    appearances: others,
    holdings: owned.bookIds.length > 0 ? owned.holdings : null,
    checking: owned.bookIds.length === 0 && owned.checking,
    originalTitle: frenchEdition ? item.title : null,
    matched,
    releaseDate: item.releaseDate,
    publisher: item.publisher,
  };
}
