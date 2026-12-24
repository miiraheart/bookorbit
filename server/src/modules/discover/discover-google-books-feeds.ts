import { Logger } from '@nestjs/common';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import {
  GOOGLE_BOOKS_LIMITS,
  googleBooksFeedKey,
  googleBooksOrigin,
  googleBooksPath,
  type GOOGLE_BOOKS_QUERIES,
} from './discover-google-books.config';
import { isStop, type DiscoverFetcher } from './discover-fetcher';
import type { FeedResult } from './discover-feeds';
import type { TitleMatcher } from './discover-title-matcher';
import { isLastGooglePage, parseGoogleVolumes, type GoogleBook } from './parsers/google-books.parser';

/**
 * A genre's French new releases from Google Books, newest first. Each book becomes its Goodreads edition when
 * its ISBN finds one (the same ISBN lookup Apple's books use, so a book on both is one book); otherwise it
 * keeps the API's French title and cover.
 */
export async function fetchGoogleBooksFeed(
  fetcher: DiscoverFetcher,
  key: string,
  query: (typeof GOOGLE_BOOKS_QUERIES)[number],
  matcher: TitleMatcher,
  now: number,
): Promise<FeedResult> {
  const byIsbn = new Map<string, GoogleBook>();
  for (let page = 0; page < GOOGLE_BOOKS_LIMITS.pages; page++) {
    const startIndex = page * GOOGLE_BOOKS_LIMITS.maxResults;
    const body = await readPage(fetcher, key, query, startIndex);
    if (body === null) break;
    for (const book of parseGoogleVolumes(body, now, GOOGLE_BOOKS_LIMITS.maxAgeDays)) if (!byIsbn.has(book.isbn13)) byIsbn.set(book.isbn13, book);
    if (isLastGooglePage(body, startIndex, GOOGLE_BOOKS_LIMITS.maxResults)) break;
  }
  const found = [...byIsbn.values()].sort((a, b) => b.publishedDate.localeCompare(a.publishedDate));
  // Two editions (print and ebook ISBNs) can be one Goodreads book: it is listed once, at its newest edition.
  const seen = new Set<string>();
  const books = (await matcher.resolveIsbns(found)).filter((book) => !seen.has(book.goodreadsId) && seen.add(book.goodreadsId));
  return {
    feedKey: googleBooksFeedKey(query.tab),
    shelf: 'new',
    language: 'fr',
    entries: books.map((book, index) => ({ book, tab: query.tab, rank: index + 1, award: null, votes: null })),
    minBooks: 1,
  };
}

const logger = new Logger('DiscoverGoogleBooks');

/**
 * One page of results. The first page must answer; a later one that is missing or fails ends the paging and
 * keeps what was read. A bot check, a throttle or the run cap still stops the source.
 */
async function readPage(
  fetcher: DiscoverFetcher,
  key: string,
  query: (typeof GOOGLE_BOOKS_QUERIES)[number],
  startIndex: number,
): Promise<string | null> {
  const first = startIndex === 0;
  const startedAt = Date.now();
  try {
    const body = await fetcher.page(googleBooksPath(query.words, startIndex), googleBooksOrigin(key));
    if (body === null && first) throw new Error(`no Google Books answer for ${query.tab}`);
    return body;
  } catch (err) {
    if (first || isStop(err)) throw err;
    const error = err instanceof Error ? err : new Error(String(err));
    logger.warn(
      `[discover.google_books] [fail] tab=${query.tab} startIndex=${startIndex} durationMs=${Date.now() - startedAt} errorClass=${error.name} error="${sanitizeLogValue(error.message.slice(0, 200))}" - later page failed, kept earlier pages`,
    );
    return null;
  }
}
