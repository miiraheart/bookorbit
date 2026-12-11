import { APPLE_ORIGIN } from './discover.config';
import { APPLE_CHARTS, appleChartPath, appleFeedKey } from './discover-apple.config';
import type { DiscoverFetcher } from './discover-fetcher';
import type { FeedResult } from './discover-feeds';
import type { IsbnBook, TitleMatcher } from './discover-title-matcher';
import { isFrenchIsbn, parseAppleChart } from './parsers/apple-chart.parser';

type AppleChart = (typeof APPLE_CHARTS)[number];

/** The places of a chart whose books are matched to Goodreads first, every chart's before any chart's rest. */
export const APPLE_TOP_FIRST = 10;

/**
 * One Apple Books France chart tonight, French-language books only: the store also sells English ebooks,
 * and a book without an ISBN cannot be told apart, so both are left out.
 */
export async function readAppleChart(fetcher: DiscoverFetcher, chart: AppleChart): Promise<IsbnBook[]> {
  const path = appleChartPath(chart.genreId);
  const body = await fetcher.page(path, APPLE_ORIGIN);
  if (body === null) throw new Error(`no Apple chart ${path}`);
  return parseAppleChart(body).flatMap((book) => (isFrenchIsbn(book.isbn13) ? [{ ...book, isbn13: book.isbn13! }] : []));
}

/** A chart's feed: each book its Goodreads French edition when the ISBN finds one, else Apple's title, author and cover. */
export async function appleChartFeed(chart: AppleChart, books: readonly IsbnBook[], matcher: TitleMatcher): Promise<FeedResult> {
  const resolved = await matcher.resolveIsbns(books);
  return {
    feedKey: appleFeedKey(chart.tab),
    shelf: 'chart',
    language: 'fr',
    entries: resolved.map((book, index) => ({ book, tab: chart.tab, rank: index + 1, award: null, votes: null })),
    minBooks: 1,
    snapshot: true,
  };
}

/** One chart read and matched at once. */
export async function fetchAppleChartFeed(fetcher: DiscoverFetcher, chart: AppleChart, matcher: TitleMatcher): Promise<FeedResult> {
  return appleChartFeed(chart, await readAppleChart(fetcher, chart), matcher);
}
