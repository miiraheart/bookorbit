import type { DiscoverChartCountry, DiscoverGenreTab, DiscoverPeriod } from '@bookorbit/types';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The site-wide `/book/most_read` charts, refreshed nightly: everywhere and in France, for each period. */
export const CHART_FEEDS: readonly { country: DiscoverChartCountry; period: DiscoverPeriod }[] = [
  { country: 'all', period: 'week' },
  { country: 'all', period: 'month' },
  { country: 'all', period: 'year' },
  { country: 'fr', period: 'week' },
  { country: 'fr', period: 'month' },
  { country: 'fr', period: 'year' },
];

/**
 * Per genre tab, the Goodreads slugs of its new releases, all-time popular shelf and list catalogue
 * pages. These are refreshed twice a week; the weekly most read pages stay in `TRENDING_GENRES`.
 */
export const GENRE_SOURCES: readonly { tab: DiscoverGenreTab; slug: string }[] = [
  { tab: 'fantasy', slug: 'fantasy' },
  { tab: 'science-fiction', slug: 'science-fiction' },
  { tab: 'mystery-thriller', slug: 'thriller' },
  { tab: 'romance', slug: 'romance' },
  { tab: 'literary-fiction', slug: 'literary-fiction' },
  { tab: 'historical-fiction', slug: 'historical-fiction' },
  { tab: 'horror', slug: 'horror' },
  { tab: 'young-adult', slug: 'young-adult' },
  { tab: 'nonfiction', slug: 'non-fiction' },
];

/** New releases, popular shelves and list catalogues come back when their last pass is this many nights old. */
export const DISCOVER_PERIODIC_NIGHTS = 3;

export const DISCOVER_LISTS = {
  /** Lists per genre whose first page is refreshed every night. */
  topPerTab: 5,
  /** Any other list page read on demand is kept this long. */
  maxAgeMs: 7 * DAY_MS,
  /** 100 books a page; deeper pages are not offered. */
  maxPages: 5,
  booksPerPage: 100,
} as const;

/** After a bot challenge or a lasting throttle, nothing at all is sent to Goodreads for this long: nightly, on demand or lookups. */
export const DISCOVER_PAUSE_MS = 6 * 60 * 60 * 1000;

/** Pages read while someone is looking, on top of the nightly pass, through the same paced session. */
export const DISCOVER_ON_DEMAND = {
  perUserLimit: 6,
  perUserWindowMs: 10 * 60 * 1000,
  /** Page reads in any 60 minutes for everyone together, counted in a sliding window. */
  perHourReads: 40,
  /** Requests one page read may spend, retries included. */
  requestsPerRead: 3,
} as const;

/** Book details for the in-app sheet: kept 30 days, a failure remembered 6 hours, and lookups limited per user and for everyone. */
export const DISCOVER_DETAIL = {
  maxAgeMs: 30 * DAY_MS,
  failureTtlMs: 6 * 60 * 60 * 1000,
  perUserLimit: 20,
  perUserWindowMs: 10 * 60 * 1000,
  perHourLookups: 60,
} as const;

/** Nightly chart history: how long it is kept, and how many nights a month or year standing needs before it replaces the seed. */
export const DISCOVER_HISTORY = {
  keepDays: 400,
  monthDays: 30,
  yearDays: 365,
  monthMinNights: 7,
  yearMinNights: 30,
} as const;

/** Shelf sizes on the tab page; "See all" reads up to `grid`. */
export const DISCOVER_SHELF_LIMITS = { ranking: 10, row: 20, lists: 12, grid: 100, becauseRows: 3 } as const;

/** Worth the hype and hidden gems: a high rating, and a crowd that is large, or middling. */
export const DISCOVER_QUALITY = {
  minRating: 4.2,
  hypeMinRatings: 10_000,
  gemMinRatings: 1_000,
  gemMaxRatings: 75_000,
} as const;

/** When the nightly pass starts, in the server's time zone; the book checks' stop ends before the next one. */
export const DISCOVER_NIGHTLY_CRON = '30 3 * * *';
