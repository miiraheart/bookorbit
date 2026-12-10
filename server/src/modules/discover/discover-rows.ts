import {
  DISCOVER_GENRE_TABS,
  DISCOVER_ITEM_SOURCE,
  type DiscoverAppearance,
  type DiscoverGenreTab,
  type DiscoverItem,
  type DiscoverLanguageFilter,
  type GoodreadsRequests,
} from '@bookorbit/types';

import { newestRequest } from '../goodreads/goodreads-requests';
import { awardKeyOf } from './discover-feeds';
import type { StoredDiscoverEntry } from './discover.repository';

/** "Sunrise on the Reaping (The Hunger Games, #0)": Goodreads appends the series, which no library title carries. */
const SERIES_SUFFIX_RE = /\s*\([^()]*\)\s*$/;

export function bareTitle(title: string): string {
  const bare = title.replace(SERIES_SUFFIX_RE, '').trim();
  return bare || title;
}

export function inLanguage(entries: readonly StoredDiscoverEntry[], lang: DiscoverLanguageFilter): StoredDiscoverEntry[] {
  return lang === 'all' ? [...entries] : entries.filter((entry) => entry.item.language === lang);
}

function tabIndex(tab: string): number {
  const index = DISCOVER_GENRE_TABS.indexOf(tab as DiscoverGenreTab);
  return index === -1 ? DISCOVER_GENRE_TABS.length : index;
}

function firstPerItem(entries: readonly StoredDiscoverEntry[], limit: number): StoredDiscoverEntry[] {
  const seen = new Set<number>();
  const kept: StoredDiscoverEntry[] = [];
  for (const entry of entries) {
    if (seen.has(entry.item.id)) continue;
    seen.add(entry.item.id);
    kept.push(entry);
    if (kept.length >= limit) break;
  }
  return kept;
}

/** Most read first; across tabs the places interleave (every genre's first, then every second), each book once. */
export function trendingRow(entries: readonly StoredDiscoverEntry[], limit: number): StoredDiscoverEntry[] {
  const trending = entries.filter((entry) => entry.shelf === 'trending');
  trending.sort((a, b) => a.rank - b.rank || tabIndex(a.tab) - tabIndex(b.tab) || a.feedKey.localeCompare(b.feedKey));
  return firstPerItem(trending, limit);
}

/** Winners before nominees, each newest first, then by place on the page. Each book once. */
export function awardsRow(entries: readonly StoredDiscoverEntry[], limit: number): StoredDiscoverEntry[] {
  const awards = entries.filter((entry) => entry.shelf === 'award');
  const roleRank = (entry: StoredDiscoverEntry) => (entry.awardRole === 'nominee' ? 1 : 0);
  awards.sort(
    (a, b) => roleRank(a) - roleRank(b) || (b.awardYear ?? 0) - (a.awardYear ?? 0) || a.rank - b.rank || a.feedKey.localeCompare(b.feedKey),
  );
  return firstPerItem(awards, limit);
}

function appearanceOf(entry: StoredDiscoverEntry): DiscoverAppearance {
  return {
    shelf: entry.shelf,
    tab: entry.tab as DiscoverGenreTab,
    rank: entry.rank,
    award:
      entry.shelf === 'award' && entry.awardName && entry.awardYear !== null
        ? { key: awardKeyOf(entry.feedKey), name: entry.awardName, year: entry.awardYear, role: entry.awardRole ?? 'winner' }
        : null,
  };
}

/** Every other place the book shows up, awards first, one line per feed. */
export function otherAppearances(entry: StoredDiscoverEntry, all: readonly StoredDiscoverEntry[]): DiscoverAppearance[] {
  const seen = new Set<string>([entry.feedKey]);
  const others: DiscoverAppearance[] = [];
  for (const other of all) {
    if (other.item.id !== entry.item.id || seen.has(other.feedKey)) continue;
    seen.add(other.feedKey);
    others.push(appearanceOf(other));
  }
  return others.sort((a, b) => (a.award ? 0 : 1) - (b.award ? 0 : 1) || (b.award?.year ?? 0) - (a.award?.year ?? 0));
}

export interface ItemOwnership {
  bookIds: number[];
  possiblyOwnedBookId: number | null;
  possiblyOwnedTitle: string | null;
  requests: GoodreadsRequests;
}

export function toDiscoverItem(entry: StoredDiscoverEntry, others: DiscoverAppearance[], owned: ItemOwnership): DiscoverItem {
  const { item } = entry;
  const certain = owned.bookIds.length > 0;
  return {
    key: item.goodreadsId,
    goodreadsId: item.goodreadsId,
    title: item.title,
    authors: item.authors,
    rating: null,
    isbn13: null,
    coverUrl: item.coverUrl,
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
    language: item.language,
    trendingRank: entry.shelf === 'trending' ? entry.rank : null,
    award: appearanceOf(entry).award,
    appearances: others,
    possiblyOwnedBookId: certain ? null : owned.possiblyOwnedBookId,
    possiblyOwnedTitle: certain ? null : owned.possiblyOwnedTitle,
  };
}

function unheld(item: DiscoverItem): boolean {
  return item.bookIds.length === 0 && item.possiblyOwnedBookId === null;
}

/** The top trending book this user holds no copy of, else the newest such award winner. Stable for a day, since feeds refresh nightly. */
export function pickFeatured(trending: readonly DiscoverItem[], awards: readonly DiscoverItem[]): DiscoverItem | null {
  return trending.find(unheld) ?? awards.find((item) => item.award?.role === 'winner' && unheld(item)) ?? null;
}
