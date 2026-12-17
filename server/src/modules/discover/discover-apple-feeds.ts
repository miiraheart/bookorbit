import { APPLE_ORIGIN } from './discover.config';
import { APPLE_CHARTS, appleChartPath, appleFeedKey } from './discover-apple.config';
import type { DiscoverFetcher } from '../goodreads-http/discover-fetcher';
import type { FeedResult } from './discover-feeds';
import type { TitleMatcher } from './discover-title-matcher';
import { isFrenchIsbn, parseAppleChart } from './parsers/apple-chart.parser';

/**
 * One Apple Books France chart tonight, French-language books only: the store also sells English ebooks,
 * and a book without an ISBN cannot be told apart, so both are left out. Each book becomes its Goodreads
 * French edition when the ISBN finds one; otherwise it keeps Apple's title, author and cover.
 */
export async function fetchAppleChartFeed(
  fetcher: DiscoverFetcher,
  chart: (typeof APPLE_CHARTS)[number],
  matcher: TitleMatcher,
): Promise<FeedResult> {
  const path = appleChartPath(chart.genreId);
  const body = await fetcher.page(path, APPLE_ORIGIN);
  if (body === null) throw new Error(`no Apple chart ${path}`);
  const french = parseAppleChart(body).filter((book) => isFrenchIsbn(book.isbn13));
  const books = await matcher.resolveIsbns(french.map((book) => ({ ...book, isbn13: book.isbn13! })));
  return {
    feedKey: appleFeedKey(chart.tab),
    shelf: 'chart',
    language: 'fr',
    entries: books.map((book, index) => ({ book, tab: chart.tab, rank: index + 1, award: null, votes: null })),
    minBooks: 1,
    snapshot: true,
  };
}
