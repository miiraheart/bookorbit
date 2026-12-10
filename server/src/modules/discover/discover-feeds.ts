import type { DiscoverAwardRole, DiscoverGenreTab, DiscoverLanguage, DiscoverShelf } from '@bookorbit/types';

import { CHOICE_CATEGORY_TABS, DISCOVER_POLITENESS, type JuriedPrize } from './discover.config';
import type { DiscoverFetcher } from './discover-fetcher';
import { parseAwardPage, type AwardRow } from './parsers/goodreads-award.parser';
import { parseChoiceCategory, parseChoiceIndex, type ChoiceCategoryLink } from './parsers/goodreads-choice.parser';
import { parseGenreMostRead } from './parsers/goodreads-genre.parser';
import type { ParsedBook } from './parsers/goodreads-page-utils';

export interface FeedAward {
  name: string;
  year: number;
  role: DiscoverAwardRole;
}

export interface FeedEntry {
  book: ParsedBook;
  tab: DiscoverGenreTab;
  rank: number;
  award: FeedAward | null;
}

/** A parsed feed, ready to replace the stored one. */
export interface FeedResult {
  feedKey: string;
  shelf: DiscoverShelf;
  language: DiscoverLanguage;
  entries: FeedEntry[];
  /** Fewer distinct books than this means the page did not parse: the stored rows stay. Defaults to `minRowsPerFeed`. */
  minBooks?: number;
}

export const trendingFeedKey = (slug: string) => `gr:most_read:${slug}`;
export const choiceIndexKey = (year: number) => `gr:choice:${year}`;
export const choiceFeedKey = (year: number, category: string) => `gr:choice:${year}:${category}`;
export const prizeFeedKey = (prize: Pick<JuriedPrize, 'key'>) => `gr:award:${prize.key}`;

/** The key a client localizes an award by: `booker` for `gr:award:booker`, `choice:fantasy` for `gr:choice:2026:fantasy`. */
export function awardKeyOf(feedKey: string): string {
  const choice = /^gr:choice:\d{4}:(.+)$/.exec(feedKey);
  if (choice) return `choice:${choice[1]}`;
  return feedKey.replace(/^gr:award:/, '');
}

function entriesFor(books: readonly ParsedBook[], tabs: readonly DiscoverGenreTab[], award: (index: number) => FeedAward | null): FeedEntry[] {
  return tabs.flatMap((tab) => books.map((book, index) => ({ book, tab, rank: index + 1, award: award(index) })));
}

export async function fetchTrendingFeed(fetcher: DiscoverFetcher, slug: string, tab: DiscoverGenreTab): Promise<FeedResult> {
  const html = await fetcher.page(`/genres/most_read/${slug}`);
  if (html === null) throw new Error(`no genre page for ${slug}`);
  return { feedKey: trendingFeedKey(slug), shelf: 'trending', language: 'en', entries: entriesFor(parseGenreMostRead(html), [tab], () => null) };
}

/** The year's categories that map to a tab; null when Goodreads has no index for that year yet. */
export async function fetchChoiceIndex(fetcher: DiscoverFetcher, year: number): Promise<ChoiceCategoryLink[] | null> {
  const html = await fetcher.page(`/choiceawards/best-books-${year}`);
  if (html === null) return null;
  const links = parseChoiceIndex(html, year).filter((link) => CHOICE_CATEGORY_TABS[link.category]);
  return links.length > 0 ? links : null;
}

export async function fetchChoiceFeed(fetcher: DiscoverFetcher, year: number, link: ChoiceCategoryLink, withNominees: boolean): Promise<FeedResult> {
  const html = await fetcher.page(`/choiceawards/${link.slug}`);
  if (html === null) throw new Error(`no Choice page ${link.slug}`);
  const nominees = parseChoiceCategory(html).filter((book) => withNominees || book.role === 'winner');
  const name = `Goodreads Choice: ${link.label}`.slice(0, 120);
  return {
    feedKey: choiceFeedKey(year, link.category),
    shelf: 'award',
    language: 'en',
    entries: entriesFor(nominees, CHOICE_CATEGORY_TABS[link.category] ?? [], (index) => ({ name, year, role: nominees[index].role })),
    minBooks: withNominees ? undefined : 1,
  };
}

/** The main prize's lines from `fromYear` on. `done` once the page reaches older years, which are listed newest first. */
export function selectPrizeRows(
  rows: readonly AwardRow[],
  prize: Pick<JuriedPrize, 'category'>,
  fromYear: number,
): { kept: AwardRow[]; done: boolean } {
  const main = rows.filter((row) => prize.category.test(row.category));
  return { kept: main.filter((row) => row.year >= fromYear), done: main.some((row) => row.year < fromYear) };
}

/** Winners of a juried prize over the kept years, newest first, paging as far as needed and no further. */
export async function fetchPrizeFeed(fetcher: DiscoverFetcher, prize: JuriedPrize, fromYear: number): Promise<FeedResult> {
  const kept: AwardRow[] = [];
  let path: string | null = prize.path;
  for (let page = 0; path && page < DISCOVER_POLITENESS.maxAwardPages; page += 1) {
    const html = await fetcher.page(path);
    if (html === null) throw new Error(`no award page ${path}`);
    const parsed = parseAwardPage(html);
    const selected = selectPrizeRows(parsed.rows, prize, fromYear);
    for (const row of selected.kept) if (!kept.some((seen) => seen.goodreadsId === row.goodreadsId)) kept.push(row);
    if (selected.done || selected.kept.length === 0) break;
    path = parsed.nextPath;
  }
  kept.sort((a, b) => b.year - a.year);
  return {
    feedKey: prizeFeedKey(prize),
    shelf: 'award',
    language: prize.language,
    entries: entriesFor(kept, prize.tabs, (index) => ({ name: prize.name, year: kept[index].year, role: 'winner' })),
  };
}
