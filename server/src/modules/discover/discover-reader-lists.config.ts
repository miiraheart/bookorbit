import type { DiscoverTabKey } from '@bookorbit/types';

const DAY = 24 * 60 * 60 * 1000;

/** Livraddict's members' all-time best rated novels, per tab (the young adult top is by readership, not genre). */
export const LIVRADDICT_TOPS: readonly { tab: DiscoverTabKey; query: string }[] = [
  { tab: 'all', query: 'format=roman' },
  { tab: 'fantasy', query: 'format=roman&g=Fantasy' },
  { tab: 'science-fiction', query: 'format=roman&g=Science-Fiction' },
  { tab: 'horror', query: 'format=roman&g=Horreur' },
  { tab: 'mystery-thriller', query: 'format=roman&g=Thriller' },
  { tab: 'romance', query: 'format=roman&g=Romance' },
  { tab: 'historical-fiction', query: 'format=roman&g=Historique' },
  { tab: 'literary-fiction', query: 'format=roman&g=Contemporain' },
  { tab: 'young-adult', query: 'format=roman&lectorat=young-adult' },
  { tab: 'nonfiction', query: 'format=essai' },
];

export const livraddictFeedKey = (tab: DiscoverTabKey) => `la:top:${tab}`;
export const livraddictPath = (query: string) => `/biblio/toplivres.php?${query}`;

export const PARIS_FEED_KEY = 'pa:reserved';
export const PARIS_PATH =
  '/api/explore/v2.1/catalog/datasets/les-1000-titres-les-plus-reserves-dans-les-bibliotheques-de-pret/records?where=type_de_document%3D%22Livre%20adulte%22&order_by=reservations%20desc&limit=30';

/**
 * French reader lists change slowly: a Livraddict top is read again after 25 days, three a night at most
 * (all of them on a full pass); the Paris list, which the city updates weekly, after 6 days. Rows kept per list.
 */
export const READER_LISTS = { livraddictMaxAgeMs: 25 * DAY, livraddictPerNight: 3, parisMaxAgeMs: 6 * DAY, rows: 20 } as const;
