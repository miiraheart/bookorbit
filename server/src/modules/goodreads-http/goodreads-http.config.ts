import { PROVIDER_TIMEOUT_MS } from '../metadata-fetch/providers/provider-constants';

export const GOODREADS_BASE_URL = 'https://www.goodreads.com';

/** Hosts a page may end on after redirects; anything else is not read. */
export const GOODREADS_HOSTS: readonly string[] = ['www.goodreads.com', 'goodreads.com'];

/** A site the polite fetcher reads pages from, and the hosts a page may end on after redirects. */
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

export const GOODREADS_ORIGIN: DiscoverOrigin = { base: GOODREADS_BASE_URL, hosts: GOODREADS_HOSTS };

export const DISCOVER_HEADERS: HeadersInit = {
  'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
};

/**
 * One request at a time, spaced out, capped per run; a bot challenge or a lasting throttle ends the whole pass.
 * The cap sits above the largest planned pass (a full admin pass with the French sources, about 210 requests while their books are new) and stops a runaway one.
 */
export const GOODREADS_POLITENESS = {
  spacingMs: 6_000,
  maxRequestsPerRun: 220,
  retryWaitsMs: [30_000, 60_000] as readonly number[],
  maxRetryAfterMs: 120_000,
  maxPageBytes: 5 * 1024 * 1024,
  timeoutMs: PROVIDER_TIMEOUT_MS.SCRAPE,
} as const;

/** How long every Goodreads caller waits after a bot check or a lasting throttle. */
export const GOODREADS_PAUSE_MS = 6 * 60 * 60 * 1000;
