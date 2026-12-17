import type { DiscoverGenreTab } from '@bookorbit/types';

import type { DiscoverOrigin } from '../goodreads-http/goodreads-http.config';

/** The app setting holding the Google Books API key Mira pastes in Settings, Discover. */
export const GOOGLE_BOOKS_KEY_SETTING = 'discover_google_books_key';

/** Google Books subject searches per genre tab, French books only, newest first. */
export const GOOGLE_BOOKS_QUERIES: readonly { tab: DiscoverGenreTab; subject: string }[] = [
  { tab: 'fantasy', subject: 'fantasy' },
  { tab: 'science-fiction', subject: 'science fiction' },
  { tab: 'literary-fiction', subject: 'literary fiction' },
  { tab: 'romance', subject: 'romance' },
  { tab: 'young-adult', subject: 'young adult' },
  { tab: 'mystery-thriller', subject: 'thriller' },
  { tab: 'horror', subject: 'horror' },
  { tab: 'nonfiction', subject: 'essays' },
  { tab: 'historical-fiction', subject: 'historical fiction' },
];

/**
 * One request per tab a night, well under the free daily quota (1,000 requests). A release counts as new
 * for 120 days.
 */
export const GOOGLE_BOOKS_LIMITS = { maxResults: 40, maxAgeDays: 120, dailyQuota: 1000 } as const;

export const googleBooksFeedKey = (tab: DiscoverGenreTab) => `gb:new:${tab}`;

export const googleBooksPath = (subject: string) =>
  `/books/v1/volumes?${new URLSearchParams({ q: `subject:"${subject}"`, langRestrict: 'fr', orderBy: 'newest', printType: 'books', maxResults: String(GOOGLE_BOOKS_LIMITS.maxResults) })}`;

/** The API with the key in a header, so it never shows in a URL, a log line or a stored error. */
export function googleBooksOrigin(key: string): DiscoverOrigin {
  return { base: 'https://www.googleapis.com', hosts: ['www.googleapis.com'], acceptLanguage: 'fr-FR,fr;q=0.9', headers: { 'x-goog-api-key': key } };
}
