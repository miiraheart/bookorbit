import {
  DISCOVER_SHELF_KEYS,
  DISCOVER_SOURCE_KEYS,
  type DiscoverShelfKey,
  type DiscoverSourceKey,
  type DiscoverSourceSettings,
} from '@bookorbit/types';

import { APPLE_CHARTS } from './discover-apple.config';
import { BNF_REQUESTS_PER_RUN } from './discover-bnf.config';
import { GOOGLE_BOOKS_LIMITS } from './discover-google-books.config';
import { DISCOVER_MATCHING } from './discover-french.config';
import { DISCOVER_OWNERSHIP } from './discover-holdings';
import { NOOSFERE_LIMITS } from './discover-noosfere.config';
import { READER_LISTS } from './discover-reader-lists.config';
import { canProxy } from './discover-source-proxy';

/** Which feeds each source fills, by feed key prefix. Hardcover fills none yet. */
const PREFIXES: Record<DiscoverSourceKey, readonly string[]> = {
  'goodreads-charts': ['gr:chart:', 'gr:dated:'],
  'goodreads-genres': ['gr:most_read:', 'gr:new:', 'gr:popular:'],
  'goodreads-lists': ['gr:lists:', 'gr:list:'],
  'goodreads-prizes': ['gr:award:', 'gr:choice:'],
  'wikipedia-prizes': ['wp:'],
  'apple-fr': ['ap:'],
  'google-books': ['gb:'],
  noosfere: ['ns:'],
  livraddict: ['la:'],
  paris: ['pa:'],
  hardcover: [],
  'bnf-nouveautes': ['bn:'],
};

/** At most this many requests a night per source (lookups and book checks are counted with Goodreads). */
export const SOURCE_REQUESTS: Record<DiscoverSourceKey, number> = {
  'goodreads-charts': 8,
  'goodreads-genres': 37,
  'goodreads-lists': 45,
  'goodreads-prizes': 57,
  'wikipedia-prizes': 4,
  'apple-fr': APPLE_CHARTS.length,
  'google-books': GOOGLE_BOOKS_LIMITS.queriesPerNight,
  noosfere: NOOSFERE_LIMITS.months + NOOSFERE_LIMITS.bookPagesPerRun,
  livraddict: READER_LISTS.livraddictPerNight,
  paris: 1,
  hardcover: 0,
  'bnf-nouveautes': BNF_REQUESTS_PER_RUN,
};

/** Goodreads lookups and book checks a night, shared by every source that matches books to Goodreads. */
export const MATCHING_REQUESTS = DISCOVER_MATCHING.lookupsPerRun + DISCOVER_OWNERSHIP.checksPerNight;

/** Read in the slow afternoon slot instead of the nightly pass. */
export const SLOW_SOURCE_KEYS: ReadonlySet<DiscoverSourceKey> = new Set(['noosfere', 'livraddict', 'bnf-nouveautes']);

export const AVAILABLE_SOURCES: ReadonlySet<DiscoverSourceKey> = new Set(DISCOVER_SOURCE_KEYS.filter((key) => key !== 'hardcover'));

export function sourceOf(feedKey: string): DiscoverSourceKey | null {
  return DISCOVER_SOURCE_KEYS.find((key) => PREFIXES[key].some((prefix) => feedKey.startsWith(prefix))) ?? null;
}

const KNOWN = new Set<string>(DISCOVER_SOURCE_KEYS);

/** Stored settings made whole: every source once (new ones at the end), unknown keys dropped. */
/** Off until an admin turns them on: sites that refused the nightly reads (2026-12-11). */
export const SOURCES_OFF_BY_DEFAULT: readonly DiscoverSourceKey[] = ['noosfere', 'livraddict'];

export function normalizeSources(data: unknown): DiscoverSourceSettings {
  if (data === null || data === undefined) return { order: [...DISCOVER_SOURCE_KEYS], disabled: [...SOURCES_OFF_BY_DEFAULT] };
  const stored = data as Partial<Record<keyof DiscoverSourceSettings, unknown>>;
  const known = (value: unknown) =>
    Array.isArray(value) ? [...new Set(value.filter((key): key is DiscoverSourceKey => typeof key === 'string' && KNOWN.has(key)))] : [];
  const order = known(stored.order);
  for (const key of DISCOVER_SOURCE_KEYS) if (!order.includes(key)) order.push(key);
  const proxies = Object.fromEntries(
    Object.entries((stored.proxies ?? {}) as Record<string, unknown>).filter(
      ([key, url]) => KNOWN.has(key) && canProxy(key as DiscoverSourceKey) && typeof url === 'string' && url.length > 0,
    ),
  ) as Partial<Record<DiscoverSourceKey, string>>;
  return { order, disabled: known(stored.disabled), ...(Object.keys(proxies).length > 0 ? { proxies } : {}) };
}

/** What the settings say about one feed: whether it may be read and shown, and its source's rank (0 first). */
export interface SourceRules {
  enabled: (feedKey: string) => boolean;
  rank: (feedKey: string) => number;
  disabled: DiscoverSourceKey[];
  order: DiscoverSourceKey[];
}

export function sourceRules(settings: DiscoverSourceSettings): SourceRules {
  const off = new Set(settings.disabled);
  return {
    disabled: settings.disabled,
    order: settings.order,
    enabled: (feedKey) => {
      const source = sourceOf(feedKey);
      return source === null || !off.has(source);
    },
    rank: (feedKey) => {
      const source = sourceOf(feedKey);
      return source === null ? settings.order.length : settings.order.indexOf(source);
    },
  };
}

export const ALL_SOURCES_ON = sourceRules(normalizeSources(null));

/** The rules of a one-source run: only that source's feeds are read; everything else is left as stored. */
export function onlySource(rules: SourceRules, only: DiscoverSourceKey): SourceRules {
  return { ...rules, enabled: (feedKey) => sourceOf(feedKey) === only };
}

/** The sources each shelf is built from; personal shelves read every source and are not listed. */
const SHELF_SOURCES: Partial<Record<DiscoverShelfKey, readonly DiscoverSourceKey[]>> = {
  'top-week': ['goodreads-charts', 'apple-fr'],
  'top-month': ['goodreads-charts', 'apple-fr'],
  'top-year': ['goodreads-charts', 'apple-fr'],
  'new-releases': ['goodreads-genres', 'google-books', 'noosfere', 'bnf-nouveautes'],
  'coming-soon': ['bnf-nouveautes', 'google-books'],
  'award-winners': ['goodreads-prizes', 'wikipedia-prizes'],
  'award-nominees': ['goodreads-prizes'],
  'worth-the-hype': ['goodreads-charts', 'goodreads-genres'],
  'hidden-gems': ['goodreads-lists', 'goodreads-genres'],
  'public-lists': ['goodreads-lists', 'livraddict'],
  france: ['goodreads-charts'],
  'france-prizes': ['goodreads-prizes', 'wikipedia-prizes'],
  'paris-reads': ['paris'],
  'book-club': ['livraddict'],
  'popular-all-time': ['goodreads-genres'],
  'published-month': ['goodreads-charts'],
  'published-year': ['goodreads-charts'],
};

/**
 * The shelves in the order their sources come, for a user who never reordered them: a shelf ranks by its
 * first source; personal shelves keep their place.
 */
export function defaultShelfOrder(settings: DiscoverSourceSettings): DiscoverShelfKey[] {
  const priority = (key: DiscoverShelfKey) => Math.min(...(SHELF_SOURCES[key] ?? []).map((source) => settings.order.indexOf(source)));
  const sourced = DISCOVER_SHELF_KEYS.filter((key) => SHELF_SOURCES[key]);
  const sorted = [...sourced].sort((a, b) => priority(a) - priority(b));
  let next = 0;
  return DISCOVER_SHELF_KEYS.map((key) => (SHELF_SOURCES[key] ? sorted[next++] : key));
}
