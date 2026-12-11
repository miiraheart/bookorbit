import type { DiscoverTabKey } from '@bookorbit/types';

/** Apple Books France top paid charts read each night: the whole store, then one genre per tab (ids from Apple's genre tree, probed 2026-12-11). */
export const APPLE_CHARTS: readonly { tab: DiscoverTabKey; genreId: string | null }[] = [
  { tab: 'all', genreId: null },
  { tab: 'fantasy', genreId: '10044' },
  { tab: 'science-fiction', genreId: '10063' },
  { tab: 'literary-fiction', genreId: '10049' },
  { tab: 'romance', genreId: '9003' },
  { tab: 'young-adult', genreId: '11165' },
  { tab: 'mystery-thriller', genreId: '9032' },
  { tab: 'horror', genreId: '10048' },
  { tab: 'nonfiction', genreId: '9002' },
  { tab: 'historical-fiction', genreId: '10047' },
];

export const APPLE_CHART_SIZE = 25;

export const appleFeedKey = (tab: DiscoverTabKey) => `ap:chart:fr:${tab}`;

export const appleChartPath = (genreId: string | null) => `/fr/rss/toppaidebooks/limit=${APPLE_CHART_SIZE}${genreId ? `/genre=${genreId}` : ''}/json`;
