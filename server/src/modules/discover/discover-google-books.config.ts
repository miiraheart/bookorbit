import type { DiscoverGenreTab } from '@bookorbit/types';

import type { DiscoverOrigin } from './discover.config';

/** The app setting holding the Google Books API key Mira pastes in Settings, Discover. */
export const GOOGLE_BOOKS_KEY_SETTING = 'discover_google_books_key';

/**
 * Google Books searches per genre tab, in French words. A `subject:` search is answered in English whatever
 * `langRestrict` says (measured 2026-12-18: 0 French ISBNs in the newest 20 for every tab), while French words
 * with `langRestrict` bring French new releases (7 to 19 per tab over three pages that day).
 */
export const GOOGLE_BOOKS_QUERIES: readonly { tab: DiscoverGenreTab; words: string }[] = [
  { tab: 'fantasy', words: 'roman fantasy' },
  { tab: 'science-fiction', words: 'roman science-fiction' },
  { tab: 'literary-fiction', words: 'roman littérature contemporaine' },
  { tab: 'romance', words: 'romance roman' },
  { tab: 'young-adult', words: 'roman young adult' },
  { tab: 'mystery-thriller', words: 'roman policier' },
  { tab: 'horror', words: 'roman horreur' },
  { tab: 'nonfiction', words: 'essai' },
  { tab: 'historical-fiction', words: 'roman historique' },
];

/**
 * Up to three pages of 20 (the most the API gives per page) per tab a night, stopping at a short page, well under the free daily quota
 * (1,000 requests). A release counts as new for 120 days.
 */
export const GOOGLE_BOOKS_LIMITS = { maxResults: 20, pages: 3, maxAgeDays: 120, dailyQuota: 1000 } as const;

export const googleBooksFeedKey = (tab: DiscoverGenreTab) => `gb:new:${tab}`;

export const googleBooksPath = (words: string, startIndex = 0) =>
  `/books/v1/volumes?${new URLSearchParams({ q: words, langRestrict: 'fr', orderBy: 'newest', printType: 'books', maxResults: String(GOOGLE_BOOKS_LIMITS.maxResults), startIndex: String(startIndex) })}`;

/** The API with the key in a header, so it never shows in a URL, a log line or a stored error. */
export function googleBooksOrigin(key: string): DiscoverOrigin {
  return { base: 'https://www.googleapis.com', hosts: ['www.googleapis.com'], acceptLanguage: 'fr-FR,fr;q=0.9', headers: { 'x-goog-api-key': key } };
}
