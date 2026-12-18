import type { DiscoverChartCountry, DiscoverGenreTab, DiscoverPeriod, DiscoverTabKey } from '@bookorbit/types';

import { DISCOVER_LISTS } from './discover-sources.config';
import type { DiscoverFetcher } from '../goodreads-http/discover-fetcher';
import { stopIfChallenge, type FeedEntry, type FeedResult } from './discover-feeds';
import { parsePopularByDate } from './parsers/goodreads-dated.parser';
import { parseGenreMostRead } from './parsers/goodreads-genre.parser';
import { parseListTag, type ParsedListCard } from './parsers/goodreads-list-tag.parser';
import type { ParsedBook } from '../goodreads-http/parsers/goodreads-page-utils';
import { parseShelfPage } from './parsers/goodreads-shelf.parser';
import { parseListHeader, parseRankedTable, type ListHeader, type RankedBook } from '../goodreads-http/parsers/goodreads-table.parser';

const DURATION: Record<DiscoverPeriod, string> = { week: 'w', month: 'm', year: 'y' };

export const chartFeedKey = (country: DiscoverChartCountry, period: DiscoverPeriod) => `gr:chart:${country}:${period}`;
export const newFeedKey = (slug: string) => `gr:new:${slug}`;
export const popularFeedKey = (slug: string) => `gr:popular:${slug}`;
export const listCatalogueKey = (tab: DiscoverGenreTab) => `gr:lists:${tab}`;
export const listFeedKey = (id: string) => `gr:list:${id}`;
export const datedFeedKey = (period: 'month' | 'year') => `gr:dated:${period}`;

/** A list page path is rebuilt from the stored catalogue path, never taken from a request. */
const LIST_PATH_RE = /^\/list\/show\/\d+(?:\.[\w%-]*)?$/;

function ranked(books: readonly RankedBook[], tab: DiscoverTabKey): FeedEntry[] {
  return books.map((book) => ({ book, tab, rank: book.rank, award: null, votes: book.votes }));
}

function inOrder(books: readonly ParsedBook[], tab: DiscoverTabKey): FeedEntry[] {
  return books.map((book, index) => ({ book, tab, rank: index + 1, award: null }));
}

async function required(fetcher: DiscoverFetcher, path: string): Promise<string> {
  const html = await fetcher.page(path);
  if (html === null) throw new Error(`no page ${path}`);
  return html;
}

/** Most read everywhere or in France this week, month or year. France claims no request language: its chart is mostly English books. */
export async function fetchChartFeed(fetcher: DiscoverFetcher, country: DiscoverChartCountry, period: DiscoverPeriod): Promise<FeedResult> {
  const path = `/book/most_read?category=all&country=${country === 'fr' ? 'FR' : 'all'}&duration=${DURATION[period]}`;
  const html = await required(fetcher, path);
  const books = stopIfChallenge(path, html, parseRankedTable(html).books);
  return {
    feedKey: chartFeedKey(country, period),
    shelf: 'chart',
    language: country === 'fr' ? null : 'en',
    filterLanguage: country === 'fr' ? 'fr' : 'en',
    entries: ranked(books, 'all'),
    snapshot: true,
  };
}

export async function fetchNewReleasesFeed(fetcher: DiscoverFetcher, slug: string, tab: DiscoverGenreTab): Promise<FeedResult> {
  const path = `/genres/new_releases/${slug}`;
  const html = await required(fetcher, path);
  const books = stopIfChallenge(path, html, parseGenreMostRead(html));
  return { feedKey: newFeedKey(slug), shelf: 'new', language: 'en', entries: inOrder(books, tab) };
}

export async function fetchPopularShelfFeed(fetcher: DiscoverFetcher, slug: string, tab: DiscoverGenreTab): Promise<FeedResult> {
  const path = `/shelf/show/${slug}`;
  const html = await required(fetcher, path);
  const books = stopIfChallenge(path, html, parseShelfPage(html));
  return { feedKey: popularFeedKey(slug), shelf: 'popular', language: 'en', entries: inOrder(books, tab) };
}

/** Popular books published this month or this year, as of `now` in the server's time zone. */
export async function fetchDatedFeed(fetcher: DiscoverFetcher, period: 'month' | 'year', now: Date): Promise<FeedResult> {
  const year = now.getFullYear();
  const path = period === 'month' ? `/book/popular_by_date/${year}/${now.getMonth() + 1}` : `/book/popular_by_date/${year}`;
  const html = await required(fetcher, path);
  const books = stopIfChallenge(path, html, parsePopularByDate(html, year));
  return { feedKey: datedFeedKey(period), shelf: 'dated', language: 'en', entries: ranked(books, 'all') };
}

export async function fetchListCatalogue(fetcher: DiscoverFetcher, slug: string): Promise<ParsedListCard[]> {
  const path = `/list/tag/${slug}`;
  const html = await required(fetcher, path);
  return [...stopIfChallenge(path, html, parseListTag(html))];
}

export interface ListPageResult {
  feed: FeedResult;
  header: ListHeader;
  hasMore: boolean;
}

/** One page of a public list, 100 books ranked by votes. Later pages add to the stored ones. */
export async function fetchListPage(fetcher: DiscoverFetcher, list: { id: string; path: string }, page: number): Promise<ListPageResult> {
  if (!LIST_PATH_RE.test(list.path) || !Number.isInteger(page) || page < 1 || page > DISCOVER_LISTS.maxPages) {
    throw new Error(`refused list page ${list.id} ${page}`);
  }
  const path = page === 1 ? list.path : `${list.path}?page=${page}`;
  const html = await required(fetcher, path);
  const table = parseRankedTable(html);
  const books = stopIfChallenge(path, html, table.books);
  return {
    feed: { feedKey: listFeedKey(list.id), shelf: 'list', language: 'en', entries: ranked(books, 'all'), minBooks: 1 },
    header: parseListHeader(html),
    hasMore: table.nextPath !== null && page < DISCOVER_LISTS.maxPages,
  };
}
