import type { DiscoverGenreTab } from '@bookorbit/types';

export const NOOSFERE_FEED_KEY = 'ns:new:fr';

/** nooSFere's month page read each slow slot, and new book pages read per slot at most. */
export const NOOSFERE_LIMITS = { months: 1, bookPagesPerRun: 2 } as const;

/**
 * The slow slot for French sites that refused the nightly burst: its own hour, 30 s between requests, a
 * handful of requests and lookups at most.
 */
export const SLOW_SOURCES = { politeness: { spacingMs: 30_000, maxRequestsPerRun: 12 }, lookups: 4 } as const;

/** nooSFere tags to Discover tabs; a book with none of them is left out. */
export const NOOSFERE_TAGS: Readonly<Record<string, readonly DiscoverGenreTab[]>> = {
  'science-fiction': ['science-fiction'],
  fantasy: ['fantasy'],
  fantastique: ['horror'],
  horreur: ['horror'],
  jeunesse: ['young-adult'],
};

/** This month's releases, the page as a reader opens it from the menu. */
export const NOOSFERE_MONTH_PATH = '/livres/parutions.asp?interv=mois';
export const noosfereBookPath = (numLivre: string) => `/livres/niourf.asp?numlivre=${numLivre}`;
export const noosfereCacheKey = (numLivre: string) => `noosfere:${numLivre}`;
