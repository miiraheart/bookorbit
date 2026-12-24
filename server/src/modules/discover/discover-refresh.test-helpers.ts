import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

import type { DiscoverGenreTab, DiscoverSourceSettings } from '@bookorbit/types';

import { TRENDING_GENRES } from './discover.config';
import { APPLE_ORIGIN, LIVRADDICT_ORIGIN, NOOSFERE_ORIGIN, PARIS_ORIGIN } from './discover.config';
import { LIVRADDICT_TOPS, livraddictFeedKey, PARIS_FEED_KEY } from './discover-reader-lists.config';
import { APPLE_CHARTS, appleChartPath } from './discover-apple.config';
import { ALL_PRIZES, DISCOVER_MATCHING } from './discover-french.config';
import { isFrenchIsbn, parseAppleChart } from './parsers/apple-chart.parser';
import { APPLE_TOP_FIRST } from './discover-apple-feeds';
import type { FeedResult } from './discover-feeds';
import type { DiscoverHistoryRepository } from './discover-history.repository';
import type { DiscoverListsRepository, StoredDiscoverList } from './discover-lists.repository';
import { periodicFeedKeys } from './discover-night-plan';
import { DiscoverPace } from './discover-pace';
import { DiscoverPageCache } from './discover-page-cache';
import type { DiscoverFrenchRepository } from './discover-french.repository';
import type { DiscoverHoldingsRepository, OwnershipPair } from './discover-holdings.repository';
import { DiscoverPassTracker } from './discover-pass-tracker';
import type { DiscoverRefreshRunsService } from './discover-refresh-runs.service';
import { normalizeSources } from './discover-sources';
import type { DiscoverSourcesRepository } from './discover-sources.repository';
import { DiscoverRefreshService } from './discover-refresh.service';
import type { DiscoverCoverService } from './discover-cover.service';
import { CHART_FEEDS, GENRE_SOURCES } from './discover-sources.config';
import type { ParsedListCard } from './parsers/goodreads-list-tag.parser';
import type { DiscoverRepository, ReplaceFeedOptions, StoredDiscoverFeed } from './discover.repository';

export const fixture = (name: string) => readFileSync(join(__dirname, 'test-fixtures', name), 'utf8');
export const NOW = Date.parse('2026-12-10T03:30:00Z');
export const DAY = 24 * 60 * 60 * 1000;

export const PAGES: Record<string, string> = {
  '/choiceawards/best-books-2026': fixture('choice-index-2026.html'),
  '/choiceawards/best-books-2025': fixture('choice-index-2025.html'),
  '/award/show/13-booker-prize': fixture('award-booker.html'),
  '/award/show/1162-prix-goncourt': fixture('award-goncourt.html'),
  '/award/show/23-nebula-award': fixture('award-nebula.html'),
  '/award/show/34922-international-booker-prize': fixture('award-international-booker.html'),
  '/award/show/862-prix-femina': fixture('award-femina.html'),
  '/award/show/2988-prix-renaudot': fixture('award-renaudot.html'),
  '/award/show/3349-grand-prix-de-l-imaginaire': fixture('award-grand-prix-imaginaire.html'),
  '/award/show/10218-prix-masterton': fixture('award-masterton.html'),
  '/award/show/25151-prix-elbakin-net': fixture('award-elbakin.html'),
};

const WIKI_PAGES: Record<string, string> = {
  '/wiki/Prix_Utopiales': 'wiki-utopiales.html',
  '/wiki/Prix_Imaginales': 'wiki-imaginales.html',
  '/wiki/Quais_du_polar': 'wiki-quais-du-polar.html',
  '/wiki/Prix_des_Incorruptibles': 'wiki-incorruptibles.html',
};

/** Each genre's catalogue gets its own list ids, so no list is shared: the worst case for the request budget. */
function catalogueFor(slug: string): string {
  const prefix = GENRE_SOURCES.findIndex((source) => source.slug === slug) + 1;
  return fixture('list-tag-fantasy.html').replace(/\/list\/show\/(\d+)/g, (_, id: string) => `/list/show/${prefix}0${id}`);
}

export function pageFor(path: string): { status: number; body: string; bytes?: Buffer } {
  if (path.startsWith(NOOSFERE_ORIGIN.base)) {
    const book = /numlivre=(\d+)$/.exec(path)?.[1];
    const name = book ? `noosfere-book-${book}.html` : path.endsWith('/livres/parutions.asp?interv=mois') ? 'noosfere-month.html' : null;
    if (!name || !existsSync(join(__dirname, 'test-fixtures', name))) return { status: 404, body: '' };
    const bytes = readFileSync(join(__dirname, 'test-fixtures', name));
    return { status: 200, body: bytes.toString('latin1'), bytes };
  }
  if (path.startsWith('https://fr.wikipedia.org/')) {
    const file = WIKI_PAGES[path.slice('https://fr.wikipedia.org'.length)];
    return file ? { status: 200, body: fixture(file) } : { status: 404, body: '' };
  }
  if (path.startsWith(`${LIVRADDICT_ORIGIN.base}/prix-livraddict/`)) return { status: 200, body: fixture('livraddict-prix-2025.html') };
  if (path.startsWith(`${LIVRADDICT_ORIGIN.base}/bookclub/`)) return { status: 200, body: fixture('livraddict-bookclub.html') };
  if (path.startsWith(LIVRADDICT_ORIGIN.base)) return { status: 200, body: fixture('livraddict-fantasy.html') };
  if (path.startsWith(PARIS_ORIGIN.base)) return { status: 200, body: fixture('paris-reserved.json') };
  if (path.startsWith('https://www.googleapis.com/')) return { status: 200, body: fixture('google-books-fantasy-fr.json') };
  if (path.startsWith('https://itunes.apple.com/'))
    return { status: 200, body: fixture(path.includes('genre=10048') ? 'apple-fr-horror.json' : 'apple-fr-fantasy.json') };
  if (/^\/book\/auto_complete\?format=json&q=97[89]\d{10}$/.test(path)) return { status: 200, body: '[]' };
  if (path.startsWith('/book/auto_complete')) return { status: 200, body: fixture('autocomplete-festin.json') };
  if (path.startsWith('/genres/most_read/')) return { status: 200, body: fixture('genre-most-read-fiction.html') };
  if (path.startsWith('/genres/new_releases/')) return { status: 200, body: fixture('new-releases-fantasy.html') };
  if (path.startsWith('/shelf/show/')) return { status: 200, body: fixture('popular-shelf-fantasy.html') };
  if (path.startsWith('/list/tag/')) return { status: 200, body: catalogueFor(path.slice('/list/tag/'.length)) };
  if (path.startsWith('/list/show/')) return { status: 200, body: fixture('list-show-best-books.html') };
  if (path.startsWith('/book/most_read'))
    return { status: 200, body: fixture(path.includes('country=FR') ? 'chart-most-read-fr-month.html' : 'chart-most-read-week.html') };
  if (path.startsWith('/book/popular_by_date/'))
    return { status: 200, body: fixture(/\/\d{4}\/\d+$/.test(path) ? 'popular-by-date-2026-12.html' : 'popular-by-date-2026.html') };
  if (path.startsWith('/choiceawards/readers-favorite-')) return { status: 200, body: fixture('choice-fantasy-2026.html') };
  const body = PAGES[path.split('?')[0]];
  return body ? { status: 200, body } : { status: 404, body: '' };
}

/** A stored list placed in some genre catalogues. */
export function storedList(id: string, tagRanks: Partial<Record<DiscoverGenreTab, number>>): StoredDiscoverList {
  return {
    id,
    path: `/list/show/${id}.Some_List`,
    title: `List ${id}`,
    bookCount: 100,
    voters: 10,
    covers: [],
    tagRanks,
    catalogueSeenAt: new Date(NOW - DAY),
    fetchedAt: null,
    pages: 0,
    hasMore: false,
  };
}

export function setup(
  options: {
    feeds?: Partial<StoredDiscoverFeed>[];
    lists?: StoredDiscoverList[];
    pace?: DiscoverPace;
    pairs?: OwnershipPair[];
    sources?: Partial<DiscoverSourceSettings>;
    googleBooksKey?: string;
    override?: (path: string, call: number) => { status: number; body: string; bytes?: Buffer } | Error | null;
  } = {},
) {
  let clock = NOW;
  const paths: string[] = [];
  const replaced: FeedResult[] = [];
  const replaceOptions: [string, ReplaceFeedOptions | undefined][] = [];
  const failed: [string, string][] = [];
  const feeds = (options.feeds ?? []).map((feed) => ({ lastAttemptAt: null, lastSuccessAt: null, lastError: null, itemCount: 0, ...feed }));
  const lists = new Map((options.lists ?? []).map((list) => [list.id, { ...list, tagRanks: { ...list.tagRanks } }]));
  const calls = { replaceFeed: 0, deleteOrphanItems: 0, prune: 0, coverPrunes: [] as string[][], deleteFeeds: [] as string[][] };
  const repo = {
    replaceFeed: (feed: FeedResult, _now?: Date, opts?: ReplaceFeedOptions) => {
      calls.replaceFeed += 1;
      replaced.push(feed);
      replaceOptions.push([feed.feedKey, opts]);
      return Promise.resolve();
    },
    markFeedFailed: (key: string, error: string) => {
      failed.push([key, error]);
      return Promise.resolve();
    },
    markFeedOk: () => Promise.resolve(),
    listFeeds: () => Promise.resolve(feeds),
    deleteFeeds: (keys: string[]) => {
      calls.deleteFeeds.push(keys);
      return Promise.resolve();
    },
    deleteOrphanItems: (): Promise<number> => {
      calls.deleteOrphanItems += 1;
      return Promise.resolve(0);
    },
    coverUrls: () => Promise.resolve(['https://i.gr-assets.com/item.jpg']),
  };
  const listsRepo = {
    all: () => Promise.resolve([...lists.values()]),
    replaceCatalogue: (tab: DiscoverGenreTab, cards: readonly ParsedListCard[]) => {
      for (const list of lists.values()) delete list.tagRanks[tab];
      cards.forEach((card, index) => {
        const held = lists.get(card.id) ?? storedList(card.id, {});
        held.path = card.path;
        held.tagRanks[tab] = index + 1;
        lists.set(card.id, held);
      });
      return Promise.resolve();
    },
    markFetched: () => Promise.resolve(),
    coverUrls: () => Promise.resolve(['https://i.gr-assets.com/list.jpg']),
  };
  const matches = new Map<string, { goodreadsId: string | null; checkedAt: Date }>();
  const sources = new Map<string, unknown>();
  const french = {
    matches: (keys: readonly string[]) =>
      Promise.resolve(new Map(keys.flatMap((key) => (matches.has(key) ? [[key, matches.get(key)!] as const] : [])))),
    saveMatch: (key: string, goodreadsId: string | null, now: Date) => {
      matches.set(key, { goodreadsId, checkedAt: now });
      return Promise.resolve();
    },
    sources: (keys: readonly string[]) =>
      Promise.resolve(new Map(keys.flatMap((key) => (sources.has(key) ? [[key, sources.get(key)] as const] : [])))),
    saveSource: (key: string, data: unknown) => {
      sources.set(key, data);
      return Promise.resolve();
    },
  };
  const history = {
    prune: () => {
      calls.prune += 1;
      return Promise.resolve(0);
    },
  };
  const pace = options.pace ?? new DiscoverPace();
  const cache = new DiscoverPageCache();
  const covers = {
    prune: (inUse: Iterable<string>) => {
      calls.coverPrunes.push([...inUse]);
      return Promise.resolve({ kept: 0, removed: 0 });
    },
  };
  /** The run rows the passes write, as the Jobs page would read them. */
  const runs: { kind: string; requestedBy: number | null; reports: number; ended: null | { status: string; counts: unknown; failure: unknown } }[] =
    [];
  const runsService = {
    begin: (kind: string, requestedBy: number | null) => {
      const run = { kind, requestedBy, reports: 0, ended: null as (typeof runs)[number]['ended'] };
      runs.push(run);
      return Promise.resolve({
        id: runs.length,
        report: () => {
          run.reports += 1;
          return Promise.resolve();
        },
        end: (status: string, counts: unknown, failure: unknown) => {
          run.ended = { status, counts, failure };
          return Promise.resolve();
        },
      });
    },
  };
  const service = new DiscoverRefreshService(
    repo as unknown as DiscoverRepository,
    listsRepo as unknown as DiscoverListsRepository,
    history as unknown as DiscoverHistoryRepository,
    pace,
    cache,
    french as unknown as DiscoverFrenchRepository,
    {
      unsettledPairs: (_since: Date, limit: number) => Promise.resolve((options.pairs ?? []).slice(0, limit)),
      uncheckedPrizeEditions: () => Promise.resolve([]),
      saveEditionLanguage: () => Promise.resolve(),
    } as unknown as DiscoverHoldingsRepository,
    {
      settings: () => Promise.resolve(normalizeSources(options.sources ?? null)),
      googleBooksKey: () => Promise.resolve(options.googleBooksKey ?? null),
    } as unknown as DiscoverSourcesRepository,
    new DiscoverPassTracker(runsService as unknown as DiscoverRefreshRunsService),
    covers as unknown as DiscoverCoverService,
  );
  service.fetchDeps = {
    now: () => clock,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    fetch: (url) => {
      const path = url.replace('https://www.goodreads.com', '');
      paths.push(path);
      const answer = options.override?.(path, paths.length) ?? pageFor(path);
      if (answer instanceof Error) return Promise.reject(answer);
      const res = new Response(answer.bytes ? new Uint8Array(answer.bytes) : answer.body, { status: answer.status });
      Object.defineProperty(res, 'url', { value: url });
      return Promise.resolve(res);
    },
  };
  return {
    service,
    repo,
    calls,
    paths,
    replaced,
    replaceOptions,
    failed,
    pace,
    cache,
    matches,
    french,
    stored: sources,
    clock: () => clock,
    runs,
    runsService,
  };
}

/** The feeds as a full award pass that started at `passAt` left them, with `failing` prizes failed in it. */
export function awardPass(passAt: number, failing: readonly string[] = []): Partial<StoredDiscoverFeed>[] {
  const at = new Date(passAt + 60_000);
  return [
    { feedKey: 'gr:choice:2026', lastAttemptAt: new Date(passAt), lastSuccessAt: new Date(passAt) },
    ...ALL_PRIZES.map((prize) =>
      failing.includes(prize.key)
        ? { feedKey: `gr:award:${prize.key}`, lastAttemptAt: at, lastSuccessAt: null, lastError: 'HTTP 410 on /award' }
        : { feedKey: `gr:award:${prize.key}`, lastAttemptAt: at, lastSuccessAt: at },
    ),
  ];
}

/** The twice-weekly pages as last read at `at`. */
export function periodicPass(at: number): Partial<StoredDiscoverFeed>[] {
  return periodicFeedKeys().map((feedKey) => ({ feedKey, lastAttemptAt: new Date(at), lastSuccessAt: new Date(at) }));
}

const DURATION = { week: 'w', month: 'm', year: 'y' } as const;
export const chartPaths = CHART_FEEDS.map(
  (chart) => `/book/most_read?category=all&country=${chart.country === 'fr' ? 'FR' : 'all'}&duration=${DURATION[chart.period]}`,
);
export const trendingPaths = TRENDING_GENRES.map((genre) => `/genres/most_read/${genre.slug}`);
export const datedPaths = ['/book/popular_by_date/2026/12', '/book/popular_by_date/2026'];
/** Apple's French charts in order, each followed by the ISBN lookups of its French books not asked yet, within the run's budget. */
export function appleNight(budget: number = DISCOVER_MATCHING.lookupsPerNight): { paths: string[]; lookups: number } {
  const asked = new Set<string>();
  const charts = APPLE_CHARTS.map((chart) => {
    const path = `${APPLE_ORIGIN.base}${appleChartPath(chart.genreId)}`;
    return { path, isbns: parseAppleChart(pageFor(path).body).flatMap((book) => (isFrenchIsbn(book.isbn13) ? [book.isbn13!] : [])) };
  });
  const paths = charts.map((chart) => chart.path);
  const ask = (isbn: string) => {
    if (asked.has(isbn) || asked.size >= budget) return;
    asked.add(isbn);
    paths.push(`/book/auto_complete?format=json&q=${isbn}`);
  };
  for (const chart of charts) chart.isbns.slice(0, APPLE_TOP_FIRST).forEach(ask);
  for (const chart of charts) chart.isbns.forEach(ask);
  return { paths, lookups: asked.size };
}

const apple = appleNight();
/** Lookups each night spends on Apple's French books (the budget left goes to the Wikipedia winners). */
export const appleLookups = apple.lookups;
/** The pages every night reads, before any list. */
export const nightlyPaths = [...chartPaths, ...apple.paths, ...trendingPaths, ...datedPaths];
/** The feeds every night stores (the lookups are not feeds). */
export const nightlyFeeds = nightlyPaths.length - appleLookups;
/** The French reader lists as last read at `at`. */
export function readerPass(at: number): Partial<StoredDiscoverFeed>[] {
  return [...LIVRADDICT_TOPS.map((top) => livraddictFeedKey(top.tab)), PARIS_FEED_KEY].map((feedKey) => ({
    feedKey,
    lastAttemptAt: new Date(at),
    lastSuccessAt: new Date(at),
  }));
}

export const quietNight = [...awardPass(NOW - DAY), ...periodicPass(NOW - DAY), ...readerPass(NOW - DAY)];
