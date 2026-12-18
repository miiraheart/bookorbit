import type { DiscoverAwardRole, DiscoverGenreTab, DiscoverLanguage, DiscoverShelf, DiscoverTabKey } from '@bookorbit/types';

import { CHOICE_CATEGORY_TABS, DISCOVER_POLITENESS, type JuriedPrize } from './discover.config';
import { DiscoverChallengeError, hasChallengeMarkers, type DiscoverFetcher } from './discover-fetcher';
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
  /** A genre tab, or "all" for site-wide pages and lists. */
  tab: DiscoverTabKey;
  rank: number;
  award: FeedAward | null;
  votes?: number | null;
}

/** A parsed feed, ready to replace the stored one. */
export interface FeedResult {
  feedKey: string;
  shelf: DiscoverShelf;
  /** The language a request for these books is filed in; null claims none (most read in France lists many English books). */
  language: DiscoverLanguage | null;
  /** The language filter these books join. Defaults to `language`. */
  filterLanguage?: DiscoverLanguage;
  entries: FeedEntry[];
  /** Fewer distinct books than this means the page did not parse: the stored rows stay. Defaults to `minRowsPerFeed`. */
  minBooks?: number;
  /** A chart whose nightly ranking is kept for the month and year standings and the movement arrows. */
  snapshot?: boolean;
}

export const trendingFeedKey = (slug: string) => `gr:most_read:${slug}`;
export const choiceIndexKey = (year: number) => `gr:choice:${year}`;
export const choiceFeedKey = (year: number, category: string) => `gr:choice:${year}:${category}`;
export const prizeFeedKey = (prize: Pick<JuriedPrize, 'key'>) => `gr:award:${prize.key}`;

/** The key a client localizes an award by: `booker` for `gr:award:booker`, `choice:fantasy` for `gr:choice:2026:fantasy`. */
export function awardKeyOf(feedKey: string): string {
  const choice = /^gr:choice:\d{4}:(.+)$/.exec(feedKey);
  if (choice) return `choice:${choice[1]}`;
  return feedKey.replace(/^(gr|wp):award:/, '');
}

function entriesFor(books: readonly ParsedBook[], tabs: readonly DiscoverGenreTab[], award: (index: number) => FeedAward | null): FeedEntry[] {
  return tabs.flatMap((tab) => books.map((book, index) => ({ book, tab, rank: index + 1, award: award(index) })));
}

/** A page that parsed to nothing but carries challenge markers was a challenge served as a success. */
export function stopIfChallenge<T>(path: string, html: string, rows: readonly T[]): readonly T[] {
  if (rows.length === 0 && hasChallengeMarkers(html)) throw new DiscoverChallengeError(path);
  return rows;
}

export async function fetchTrendingFeed(fetcher: DiscoverFetcher, slug: string, tab: DiscoverGenreTab): Promise<FeedResult> {
  const path = `/genres/most_read/${slug}`;
  const html = await fetcher.page(path);
  if (html === null) throw new Error(`no genre page for ${slug}`);
  const books = stopIfChallenge(path, html, parseGenreMostRead(html));
  return { feedKey: trendingFeedKey(slug), shelf: 'trending', language: 'en', entries: entriesFor(books, [tab], () => null), snapshot: true };
}

/** The year's categories that map to a tab; null when Goodreads has no index for that year yet. */
export async function fetchChoiceIndex(fetcher: DiscoverFetcher, year: number): Promise<ChoiceCategoryLink[] | null> {
  const path = `/choiceawards/best-books-${year}`;
  const html = await fetcher.page(path);
  if (html === null) return null;
  const links = stopIfChallenge(path, html, parseChoiceIndex(html, year)).filter((link) => CHOICE_CATEGORY_TABS[link.category]);
  return links.length > 0 ? links : null;
}

export async function fetchChoiceFeed(fetcher: DiscoverFetcher, year: number, link: ChoiceCategoryLink, withNominees: boolean): Promise<FeedResult> {
  const path = `/choiceawards/${link.slug}`;
  const html = await fetcher.page(path);
  if (html === null) throw new Error(`no Choice page ${link.slug}`);
  const nominees = stopIfChallenge(path, html, parseChoiceCategory(html)).filter((book) => withNominees || book.role === 'winner');
  const name = `Goodreads Choice: ${link.label}`.slice(0, 120);
  return {
    feedKey: choiceFeedKey(year, link.category),
    shelf: 'award',
    language: 'en',
    entries: entriesFor(nominees, CHOICE_CATEGORY_TABS[link.category] ?? [], (index) => ({ name, year, role: nominees[index].role })),
    minBooks: withNominees ? undefined : 1,
  };
}

/** Which kept section an award line belongs to: the main line, or one of the prize's extra sections. */
export function prizeSection(
  prize: Pick<JuriedPrize, 'category' | 'sections' | 'tabs'>,
  category: string,
): { tabs: readonly DiscoverGenreTab[]; label: string | null } | null {
  const section = prize.sections?.find((entry) => entry.category.test(category));
  if (section) return { tabs: section.tabs, label: section.label };
  return prize.category.test(category) ? { tabs: prize.tabs, label: null } : null;
}

/** The kept lines from `fromYear` on. `done` once the page reaches older years, which are listed newest first. */
export function selectPrizeRows(
  rows: readonly AwardRow[],
  prize: Pick<JuriedPrize, 'category' | 'sections' | 'tabs'>,
  fromYear: number,
): { kept: AwardRow[]; done: boolean } {
  const main = rows.filter((row) => prizeSection(prize, row.category));
  return { kept: main.filter((row) => row.year >= fromYear), done: main.some((row) => row.year < fromYear) };
}

/** Winners of a juried prize over the kept years (or its newest ones), newest first, paging as far as needed and no further. */
export async function fetchPrizeFeed(fetcher: DiscoverFetcher, prize: JuriedPrize, fromYear: number): Promise<FeedResult> {
  const since = prize.keepNewest ? 0 : fromYear;
  const kept: AwardRow[] = [];
  let path: string | null = prize.path;
  for (let page = 0; path && page < DISCOVER_POLITENESS.maxAwardPages; page += 1) {
    const html = await fetcher.page(path);
    if (html === null) throw new Error(`no award page ${path}`);
    const parsed = parseAwardPage(html);
    const selected = selectPrizeRows(stopIfChallenge(path, html, parsed.rows), prize, since);
    for (const row of selected.kept) if (!kept.some((seen) => seen.goodreadsId === row.goodreadsId && seen.category === row.category)) kept.push(row);
    // A page of other categories only is not the end: the prize's own rows can come on the next page.
    if (selected.done || parsed.rows.length === 0 || (prize.keepNewest && kept.length >= prize.keepNewest)) break;
    path = parsed.nextPath;
  }
  kept.sort((a, b) => b.year - a.year);
  const shown = prize.keepNewest ? kept.slice(0, prize.keepNewest) : kept;
  const entries = shown.flatMap((row, index) => {
    const section = prizeSection(prize, row.category)!;
    const name = section.label ? `${prize.name} (${section.label})` : prize.name;
    return section.tabs.map((tab) => ({
      book: row,
      tab,
      rank: index + 1,
      award: { name: name.slice(0, 120), year: row.year, role: 'winner' as const },
    }));
  });
  return { feedKey: prizeFeedKey(prize), shelf: 'award', language: prize.language, entries, minBooks: prize.keepNewest ? 1 : undefined };
}
