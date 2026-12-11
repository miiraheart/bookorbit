import type { DiscoverGenreTab } from '@bookorbit/types';

export const NOOSFERE_FEED_KEY = 'ns:new:fr';

/** nooSFere release pages read each twice-weekly pass (this month's), and new book pages read per pass at most. */
export const NOOSFERE_LIMITS = { months: 1, bookPagesPerRun: 10 } as const;

/** nooSFere tags to Discover tabs; a book with none of them is left out. */
export const NOOSFERE_TAGS: Readonly<Record<string, readonly DiscoverGenreTab[]>> = {
  'science-fiction': ['science-fiction'],
  fantasy: ['fantasy'],
  fantastique: ['horror'],
  horreur: ['horror'],
  jeunesse: ['young-adult'],
};

export const noosfereMonthPath = (year: number, month: number) => `/livres/parutions.asp?interv=mois&mois=${month}&annee=${year}`;
export const noosfereBookPath = (numLivre: string) => `/livres/niourf.asp?numlivre=${numLivre}`;
export const noosfereCacheKey = (numLivre: string) => `noosfere:${numLivre}`;
