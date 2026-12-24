import type { DiscoverGenreTab, DiscoverTabKey } from '@bookorbit/types';

const DAY = 24 * 60 * 60 * 1000;

/** Livraddict's members' all-time best rated books, per genre tab, as a reader opens them (the young adult top is by readership). */
export const LIVRADDICT_TOPS: readonly { tab: DiscoverTabKey; query: string }[] = [
  { tab: 'fantasy', query: 'g=Fantasy' },
  { tab: 'science-fiction', query: 'g=Science-Fiction' },
  { tab: 'horror', query: 'g=Horreur' },
  { tab: 'mystery-thriller', query: 'g=Thriller' },
  { tab: 'romance', query: 'g=Romance' },
  { tab: 'historical-fiction', query: 'g=Historique' },
  { tab: 'literary-fiction', query: 'g=Contemporain' },
  { tab: 'young-adult', query: 'lectorat=young-adult' },
  { tab: 'nonfiction', query: 'g=Essai' },
];

export const livraddictFeedKey = (tab: DiscoverTabKey) => `la:top:${tab}`;
export const livraddictPath = (query: string) => `/biblio/toplivres.php?${query}`;

export const PARIS_FEED_KEY = 'pa:reserved';
export const PARIS_PATH =
  '/api/explore/v2.1/catalog/datasets/les-1000-titres-les-plus-reserves-dans-les-bibliotheques-de-pret/records?where=type_de_document%3D%22Livre%20adulte%22&order_by=reservations%20desc&limit=30';

/**
 * French reader lists change slowly: a Livraddict top is read again after 25 days, two a slow slot at most;
 * the Paris list, which the city updates weekly, after 6 days. Rows kept per list.
 */
export const READER_LISTS = { livraddictMaxAgeMs: 25 * DAY, livraddictPerNight: 2, parisMaxAgeMs: 6 * DAY, rows: 20 } as const;

/** Prix Livraddict, read by year: the current year's nominees (votes come later) and last year's results. */
export const livraddictPrizeFeedKey = (year: number) => `la:prix:${year}`;
export const livraddictPrizePath = (year: number) => `/prix-livraddict/${year}/`;
export const LIVRADDICT_BOOKCLUB_FEED_KEY = 'la:bookclub';
export const LIVRADDICT_BOOKCLUB_PATH = '/bookclub/';

/** A prize page is read again after a week while it changes, a book club page weekly; the club shelf keeps its last sessions. */
export const LIVRADDICT_EVENTS = { prizeMaxAgeMs: 7 * DAY, pastPrizeMaxAgeMs: 60 * DAY, bookclubMaxAgeMs: 7 * DAY, bookclubRows: 20 } as const;

/** Prix Livraddict categories to Discover tabs; a category with none (comics, picture books) shows on the All tab only. */
export const LIVRADDICT_PRIZE_TABS: Readonly<Record<string, readonly DiscoverGenreTab[]>> = {
  'Young Adult': ['young-adult'],
  Adolescence: ['young-adult'],
  Contemporain: ['literary-fiction'],
  Romantasy: ['fantasy', 'romance'],
  Romance: ['romance'],
  Thriller: ['mystery-thriller'],
  Policier: ['mystery-thriller'],
  Historique: ['historical-fiction'],
  'Histoire vraie': ['nonfiction'],
  Fantasy: ['fantasy'],
  'Fantastique / Horreur': ['horror'],
  'Science-fiction': ['science-fiction'],
};
