import type { DiscoverTabKey } from '@bookorbit/types';

import { LIVRADDICT_ORIGIN, PARIS_ORIGIN } from './discover.config';
import type { DiscoverFetcher } from './discover-fetcher';
import type { FeedEntry, FeedResult } from './discover-feeds';
import {
  LIVRADDICT_BOOKCLUB_FEED_KEY,
  LIVRADDICT_BOOKCLUB_PATH,
  LIVRADDICT_EVENTS,
  LIVRADDICT_PRIZE_TABS,
  livraddictFeedKey,
  livraddictPath,
  livraddictPrizeFeedKey,
  livraddictPrizePath,
  PARIS_FEED_KEY,
  PARIS_PATH,
  READER_LISTS,
} from './discover-reader-lists.config';
import type { TitleMatcher } from './discover-title-matcher';
import { parseLivraddictBookclub, parseLivraddictPrize } from './parsers/livraddict-events.parser';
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

/**
 * A Prix Livraddict year: winners and nominees by category, each in its category's tabs (and the All tab), with
 * the prize badge. The books are matched to Goodreads when the run allows, else kept by title, author and cover.
 */
export async function fetchLivraddictPrizeFeed(fetcher: DiscoverFetcher, year: number, matcher: TitleMatcher): Promise<FeedResult> {
  const html = await fetcher.page(livraddictPrizePath(year), LIVRADDICT_ORIGIN);
  if (html === null) throw new Error(`no Prix Livraddict page for ${year}`);
  const rows = parseLivraddictPrize(html);
  const books = await matcher.resolve(rows);
  const entries: FeedEntry[] = rows.flatMap((row, index) => {
    const book = { ...books[index]!, coverUrl: books[index]!.coverUrl ?? row.coverUrl };
    const award = { name: `Prix Livraddict (${row.category})`, year, role: row.role };
    const tabs = LIVRADDICT_PRIZE_TABS[row.category] ?? [];
    return (['all', ...tabs] as const).map((tab) => ({ book, tab, rank: index + 1, award }));
  });
  return { feedKey: livraddictPrizeFeedKey(year), shelf: 'award', language: 'fr', entries, minBooks: 1 };
}

/** The Livraddict book club's coming and latest sessions, newest first, as a French list. */
export async function fetchLivraddictBookclubFeed(fetcher: DiscoverFetcher, matcher: TitleMatcher): Promise<FeedResult> {
  const html = await fetcher.page(LIVRADDICT_BOOKCLUB_PATH, LIVRADDICT_ORIGIN);
  if (html === null) throw new Error('no Livraddict book club page');
  const sessions = parseLivraddictBookclub(html).slice(0, LIVRADDICT_EVENTS.bookclubRows);
  const books = await matcher.resolve(sessions);
  return {
    feedKey: LIVRADDICT_BOOKCLUB_FEED_KEY,
    shelf: 'list',
    language: 'fr',
    entries: sessions.map((session, index) => ({
      book: { ...books[index]!, coverUrl: books[index]!.coverUrl ?? session.coverUrl },
      tab: 'all',
      rank: index + 1,
      award: null,
    })),
    minBooks: 1,
  };
}
