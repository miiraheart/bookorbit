import {
  GOOGLE_BOOKS_LIMITS,
  googleBooksFeedKey,
  googleBooksOrigin,
  googleBooksPath,
  type GOOGLE_BOOKS_QUERIES,
} from './discover-google-books.config';
import type { DiscoverFetcher } from './discover-fetcher';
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
    const body = await fetcher.page(googleBooksPath(query.words, startIndex), googleBooksOrigin(key));
    if (body === null) throw new Error(`no Google Books answer for ${query.tab}`);
    for (const book of parseGoogleVolumes(body, now, GOOGLE_BOOKS_LIMITS.maxAgeDays)) if (!byIsbn.has(book.isbn13)) byIsbn.set(book.isbn13, book);
    if (isLastGooglePage(body, startIndex, GOOGLE_BOOKS_LIMITS.maxResults)) break;
  }
  const found = [...byIsbn.values()].sort((a, b) => b.publishedDate.localeCompare(a.publishedDate));
  const books = await matcher.resolveIsbns(found);
  return {
    feedKey: googleBooksFeedKey(query.tab),
    shelf: 'new',
    language: 'fr',
    entries: books.map((book, index) => ({ book, tab: query.tab, rank: index + 1, award: null, votes: null })),
    minBooks: 1,
  };
}
