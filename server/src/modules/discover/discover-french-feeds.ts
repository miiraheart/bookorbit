import { WIKIPEDIA_FR_ORIGIN } from './discover.config';
import { wikiFeedKey, type WikiPrize } from './discover-french.config';
import type { DiscoverFetcher } from '../goodreads-http/discover-fetcher';
import type { FeedEntry, FeedResult } from './discover-feeds';
import type { TitleMatcher } from './discover-title-matcher';
import { parseWikiPrize } from './parsers/wikipedia-prize.parser';

/**
 * A French prize's winners from its Wikipedia page over the kept years, newest first. Each winner is
 * matched to its Goodreads book when it can be; the others stay as title and author, which the page
 * shows with a search action instead of a book page.
 */
export async function fetchWikiPrizeFeed(fetcher: DiscoverFetcher, prize: WikiPrize, fromYear: number, matcher: TitleMatcher): Promise<FeedResult> {
  const html = await fetcher.page(prize.path, WIKIPEDIA_FR_ORIGIN);
  if (html === null) throw new Error(`no Wikipedia page ${prize.path}`);
  const winners = parseWikiPrize(html, prize)
    .filter((winner) => winner.year >= fromYear)
    .sort((a, b) => b.year - a.year);
  const books = await matcher.resolve(winners);
  const entries: FeedEntry[] = winners.flatMap((winner, index) => {
    const name = (winner.label ? `${prize.name} (${winner.label})` : prize.name).slice(0, 120);
    return winner.tabs.map((tab) => ({ book: books[index], tab, rank: index + 1, award: { name, year: winner.year, role: 'winner' as const } }));
  });
  return { feedKey: wikiFeedKey(prize), shelf: 'award', language: 'fr', entries, minBooks: 1 };
}
