import type { DiscoverTabKey } from '@bookorbit/types';

import { LIVRADDICT_ORIGIN, PARIS_ORIGIN } from './discover.config';
import type { DiscoverFetcher } from '../goodreads-http/discover-fetcher';
import type { FeedResult } from './discover-feeds';
import { livraddictFeedKey, livraddictPath, PARIS_FEED_KEY, PARIS_PATH, READER_LISTS } from './discover-reader-lists.config';
import type { TitleMatcher } from './discover-title-matcher';
import { parseLivraddictTop, parseParisReserved, type ListedTitle } from './parsers/reader-lists.parser';

async function listFeed(feedKey: string, tab: DiscoverTabKey, titles: ListedTitle[], matcher: TitleMatcher): Promise<FeedResult> {
  const kept = titles.slice(0, READER_LISTS.rows);
  const books = await matcher.resolve(kept);
  return {
    feedKey,
    shelf: 'list',
    language: 'fr',
    entries: books.map((book, index) => ({ book, tab, rank: index + 1, award: null, votes: null })),
    minBooks: 1,
  };
}

/** A Livraddict genre top, its books matched to Goodreads by title and author when the run's budget allows. */
export async function fetchLivraddictFeed(
  fetcher: DiscoverFetcher,
  top: { tab: DiscoverTabKey; query: string },
  matcher: TitleMatcher,
): Promise<FeedResult> {
  const html = await fetcher.page(livraddictPath(top.query), LIVRADDICT_ORIGIN);
  if (html === null) throw new Error(`no Livraddict page ${top.query}`);
  return listFeed(livraddictFeedKey(top.tab), top.tab, parseLivraddictTop(html), matcher);
}

/** The books Paris library members reserve most now (adult books), matched the same way. */
export async function fetchParisFeed(fetcher: DiscoverFetcher, matcher: TitleMatcher): Promise<FeedResult> {
  const body = await fetcher.page(PARIS_PATH, PARIS_ORIGIN);
  if (body === null) throw new Error('no Paris open data answer');
  return listFeed(PARIS_FEED_KEY, 'all', parseParisReserved(body), matcher);
}
