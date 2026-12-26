import type { DiscoverGenreTab, DiscoverLanguage } from '@bookorbit/types';

import { PROVIDER_TIMEOUT_MS } from '../metadata-fetch/providers/provider-constants';

/** The owner's choices, kept in one place. French trending comes from Goodreads' most read in France charts. */
export const DISCOVER_OPTIONS = {
  choiceNominees: true,
  choiceYearsKept: 2,
  awardYearsKept: 10,
} as const;

/**
 * One request at a time, spaced out, capped per run; a bot challenge or a lasting throttle ends the whole pass.
 * The cap sits above the largest planned pass (a full admin pass with the French sources and Google Books' 27 pages, about 215 requests
 * while their books are new) and stops a runaway one. Goodreads alone stays at 200 a night (discover-budget.test.ts).
 */
export const DISCOVER_POLITENESS = {
  spacingMs: 6_000,
  maxRequestsPerRun: 240,
  retryWaitsMs: [30_000, 60_000] as readonly number[],
  maxRetryAfterMs: 120_000,
  maxPageBytes: 5 * 1024 * 1024,
  timeoutMs: PROVIDER_TIMEOUT_MS.SCRAPE,
  maxAwardPages: 4,
  minRowsPerFeed: 5,
} as const;

/** Award feeds change once a year: the full award pass runs again when the last one started longer ago than this (weekly, at night). */
export const DISCOVER_AWARD_REFRESH_MS = 6 * 24 * 60 * 60 * 1000;

/** On this many calendar nights after a full award pass, a prize it failed or did not reach is retried alone. */
export const DISCOVER_AWARD_RETRY_NIGHTS = 3;

export const GOODREADS_BASE_URL = 'https://www.goodreads.com';

/** Hosts a page may end on after redirects; anything else is not read. */
export const GOODREADS_HOSTS: readonly string[] = ['www.goodreads.com', 'goodreads.com'];

/** A site Discover reads pages from, and the hosts a page may end on after redirects. */
export interface DiscoverOrigin {
  base: string;
  hosts: readonly string[];
  /** For a site whose pages are Windows-1252 whatever its header says. UTF-8 otherwise. */
  encoding?: 'windows-1252';
  /** The Accept-Language an ordinary French reader's browser sends; Goodreads keeps English, its parsers read the English page. */
  acceptLanguage?: string;
  /** Extra headers, such as an API key that must stay out of the URL. */
  headers?: Record<string, string>;
}

const FRENCH_READER = 'fr-FR,fr;q=0.9,en;q=0.8';

export const GOODREADS_ORIGIN: DiscoverOrigin = { base: GOODREADS_BASE_URL, hosts: GOODREADS_HOSTS };
/** French Wikipedia, for prize winners Goodreads does not list; only `/wiki/` pages, which its robots allow. */
export const WIKIPEDIA_FR_ORIGIN: DiscoverOrigin = { base: 'https://fr.wikipedia.org', hosts: ['fr.wikipedia.org'], acceptLanguage: FRENCH_READER };
/** Apple's documented top-chart feeds for the French Books store. */
export const APPLE_ORIGIN: DiscoverOrigin = { base: 'https://itunes.apple.com', hosts: ['itunes.apple.com'], acceptLanguage: FRENCH_READER };
/** nooSFere, the French SF, fantasy and horror bibliography; its robots allow everything. */
export const NOOSFERE_ORIGIN: DiscoverOrigin = {
  base: 'https://www.noosfere.org',
  hosts: ['www.noosfere.org'],
  encoding: 'windows-1252',
  acceptLanguage: FRENCH_READER,
};
/** Livraddict, a French readers' site whose genre tops are public pages. */
export const LIVRADDICT_ORIGIN: DiscoverOrigin = { base: 'https://www.livraddict.com', hosts: ['www.livraddict.com'], acceptLanguage: FRENCH_READER };
/** Paris open data (Opendatasoft API, ODbL licence). */
export const PARIS_ORIGIN: DiscoverOrigin = { base: 'https://opendata.paris.fr', hosts: ['opendata.paris.fr'], acceptLanguage: FRENCH_READER };

export const DISCOVER_HEADERS: HeadersInit = {
  'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
};

/** `/genres/most_read/<slug>` pages, one trending feed each. Two slugs fold into the mystery and thriller tab. */
export const TRENDING_GENRES: readonly { slug: string; tab: DiscoverGenreTab }[] = [
  { slug: 'fantasy', tab: 'fantasy' },
  { slug: 'science-fiction', tab: 'science-fiction' },
  { slug: 'thriller', tab: 'mystery-thriller' },
  { slug: 'mystery', tab: 'mystery-thriller' },
  { slug: 'romance', tab: 'romance' },
  { slug: 'literary-fiction', tab: 'literary-fiction' },
  { slug: 'historical-fiction', tab: 'historical-fiction' },
  { slug: 'horror', tab: 'horror' },
  { slug: 'young-adult', tab: 'young-adult' },
  { slug: 'non-fiction', tab: 'nonfiction' },
];

/** Choice categories by the category part of their slug. Categories not listed (debut novel, audio) are not fetched. */
export const CHOICE_CATEGORY_TABS: Readonly<Record<string, readonly DiscoverGenreTab[]>> = {
  fiction: ['literary-fiction'],
  'mystery-thriller': ['mystery-thriller'],
  'historical-fiction': ['historical-fiction'],
  fantasy: ['fantasy'],
  romance: ['romance'],
  romantasy: ['romance'],
  'science-fiction': ['science-fiction'],
  horror: ['horror'],
  'ya-fiction': ['young-adult'],
  'ya-fantasy-and-science-fiction': ['young-adult'],
  nonfiction: ['nonfiction'],
  memoir: ['nonfiction'],
  'history-bio': ['nonfiction'],
};

export interface JuriedPrize {
  key: string;
  /** Goodreads award page path, pinned from `siteindex.award.xml`. */
  path: string;
  name: string;
  language: DiscoverLanguage;
  tabs: readonly DiscoverGenreTab[];
  /** The award line of the main prize; pages also list other categories, essays and longlists. */
  category: RegExp;
  /** Kept categories that go to other tabs than `tabs`, each with a short label shown after the prize name. */
  sections?: readonly { category: RegExp; tabs: readonly DiscoverGenreTab[]; label: string }[];
  /** A prize Goodreads stopped listing: its newest winners whatever their year, shown with that year. */
  keepNewest?: number;
}

const LITERARY: readonly DiscoverGenreTab[] = ['literary-fiction'];
const SPECULATIVE: readonly DiscoverGenreTab[] = ['science-fiction', 'fantasy'];

/** Hugo and Nebula pages give no genre, so their novels go to both speculative tabs. */
export const JURIED_PRIZES: readonly JuriedPrize[] = [
  { key: 'booker', path: '/award/show/13-booker-prize', name: 'Booker Prize', language: 'en', tabs: LITERARY, category: /^Booker Prize$/ },
  {
    key: 'international-booker',
    path: '/award/show/34922-international-booker-prize',
    name: 'International Booker Prize',
    language: 'en',
    tabs: LITERARY,
    category: /^International Booker Prize$/,
  },
  {
    key: 'womens-prize',
    path: '/award/show/13720-women-s-prize-for-fiction',
    name: "Women's Prize for Fiction",
    language: 'en',
    tabs: LITERARY,
    category: /^Women's Prize for Fiction$/,
  },
  {
    key: 'pulitzer',
    path: '/award/show/16-pulitzer-prize',
    name: 'Pulitzer Prize',
    language: 'en',
    tabs: LITERARY,
    category: /^Pulitzer Prize for Fiction$/,
  },
  {
    key: 'national-book-award',
    path: '/award/show/33-national-book-award',
    name: 'National Book Award',
    language: 'en',
    tabs: LITERARY,
    category: /^National Book Award for Fiction$/,
  },
  {
    key: 'hugo',
    path: '/award/show/9-hugo-award',
    name: 'Hugo Award',
    language: 'en',
    tabs: SPECULATIVE,
    category: /^Hugo Award for (?:Best )?Novel$/,
  },
  {
    key: 'nebula',
    path: '/award/show/23-nebula-award',
    name: 'Nebula Award',
    language: 'en',
    tabs: SPECULATIVE,
    category: /^Nebula Award for (?:Best )?Novel$/,
  },
  { key: 'goncourt', path: '/award/show/1162-prix-goncourt', name: 'Prix Goncourt', language: 'fr', tabs: LITERARY, category: /^Prix Goncourt$/ },
  { key: 'renaudot', path: '/award/show/2988-prix-renaudot', name: 'Prix Renaudot', language: 'fr', tabs: LITERARY, category: /^Prix Renaudot$/ },
  { key: 'femina', path: '/award/show/862-prix-femina', name: 'Prix Femina', language: 'fr', tabs: LITERARY, category: /^Prix Femina$/ },
  { key: 'medicis', path: '/award/show/1615-prix-m-dicis', name: 'Prix Médicis', language: 'fr', tabs: LITERARY, category: /^Prix Médicis$/ },
  {
    key: 'goncourt-lyceens',
    path: '/award/show/4186-prix-goncourt-des-lyc-ens',
    name: 'Prix Goncourt des Lycéens',
    language: 'fr',
    tabs: LITERARY,
    category: /^Prix Goncourt des Lycéens$/i,
  },
];
