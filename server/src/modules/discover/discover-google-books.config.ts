import type { DiscoverGenreTab } from '@bookorbit/types';

import type { DiscoverOrigin } from './discover.config';

/** The app setting holding the Google Books API key Mira pastes in Settings, Discover. */
export const GOOGLE_BOOKS_KEY_SETTING = 'discover_google_books_key';

/**
 * French houses per genre tab, searched by publisher: the API ignores `langRestrict` with `orderBy=newest`
 * and finds next to nothing by French subject, while a publisher search gives mostly recent French books.
 * Each name was measured on 2026-12-12. Harlequin gave no French books and is left to the BnF source; no
 * horror house gave recent French books (Bragelonne's Les Grands Anciens comes from the BnF).
 */
export const GOOGLE_BOOKS_PUBLISHERS: readonly { tab: DiscoverGenreTab; publisher: string }[] = [
  { tab: 'literary-fiction', publisher: 'Gallimard' },
  { tab: 'literary-fiction', publisher: 'Actes Sud' },
  { tab: 'literary-fiction', publisher: 'Albin Michel' },
  { tab: 'literary-fiction', publisher: 'Grasset' },
  { tab: 'literary-fiction', publisher: 'Seuil' },
  { tab: 'literary-fiction', publisher: 'Calmann' },
  { tab: 'mystery-thriller', publisher: 'Sonatine' },
  { tab: 'mystery-thriller', publisher: 'Fleuve' },
  { tab: 'mystery-thriller', publisher: 'Rivages' },
  { tab: 'fantasy', publisher: 'Bragelonne' },
  { tab: 'fantasy', publisher: 'Mnémos' },
  { tab: 'fantasy', publisher: 'Critic' },
  { tab: 'fantasy', publisher: 'Pygmalion' },
  { tab: 'science-fiction', publisher: 'Atalante' },
  { tab: 'science-fiction', publisher: 'Bélial' },
  { tab: 'science-fiction', publisher: 'ActuSF' },
  { tab: 'science-fiction', publisher: 'Diable Vauvert' },
  { tab: 'young-adult', publisher: 'Gallimard Jeunesse' },
  { tab: 'historical-fiction', publisher: 'Presses Cité' },
  { tab: 'romance', publisher: 'Hugo' },
  { tab: 'romance', publisher: 'Milady' },
  { tab: 'nonfiction', publisher: 'Découverte' },
  { tab: 'nonfiction', publisher: 'Arènes' },
  { tab: 'nonfiction', publisher: 'Payot' },
  { tab: 'nonfiction', publisher: 'Odile Jacob' },
  { tab: 'nonfiction', publisher: 'Tallandier' },
];

export type GoogleBooksPublisher = (typeof GOOGLE_BOOKS_PUBLISHERS)[number];

/**
 * Thirteen publisher searches a night, each kept, so every publisher is read every other night, far under the
 * free daily quota (1,000 requests). The API pages by 20. A release counts as new for 120 days; one
 * announced up to six months ahead is coming soon.
 */
export const GOOGLE_BOOKS_LIMITS = {
  pageSize: 20,
  queriesPerNight: 13,
  freshDays: 0.5,
  maxAgeDays: 120,
  maxAheadDays: 183,
  dailyQuota: 1000,
} as const;

export const googleBooksFeedKey = (tab: DiscoverGenreTab) => `gb:new:${tab}`;
export const googleBooksSoonKey = (tab: DiscoverGenreTab) => `gb:soon:${tab}`;
export const googleBooksCacheKey = (query: GoogleBooksPublisher) => `gb:pub:${query.tab}:${query.publisher}`;

/** `inpublisher:` once per word: a quoted name matched nothing useful (Actes Sud), one term per word matched the house. */
export const googleBooksPath = (publisher: string) =>
  `/books/v1/volumes?${new URLSearchParams({
    q: publisher
      .split(/\s+/)
      .map((word) => `inpublisher:${word}`)
      .join(' '),
    orderBy: 'newest',
    printType: 'books',
    maxResults: String(GOOGLE_BOOKS_LIMITS.pageSize),
  })}`;

/** The API with the key in a header, so it never shows in a URL, a log line or a stored error. */
export function googleBooksOrigin(key: string): DiscoverOrigin {
  return { base: 'https://www.googleapis.com', hosts: ['www.googleapis.com'], acceptLanguage: 'fr-FR,fr;q=0.9', headers: { 'x-goog-api-key': key } };
}
