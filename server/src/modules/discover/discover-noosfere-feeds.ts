import type { DiscoverGenreTab } from '@bookorbit/types';

import { NOOSFERE_ORIGIN } from './discover.config';
import type { DiscoverFetcher } from './discover-fetcher';
import type { FeedEntry, FeedResult } from './discover-feeds';
import { NOOSFERE_FEED_KEY, NOOSFERE_LIMITS, NOOSFERE_TAGS, noosfereBookPath, noosfereCacheKey, noosfereMonthPath } from './discover-noosfere.config';
import type { TitleMatcher } from './discover-title-matcher';
import { parseNoosfereBook, parseNoosfereMonth, type NoosfereBook, type NoosfereListed } from './parsers/noosfere.parser';

/** Where a source's book pages are kept once read. */
export interface SourceCache {
  sources(keys: readonly string[]): Promise<Map<string, unknown>>;
  saveSource(key: string, data: unknown, now: Date): Promise<void>;
}

function tabsOf(book: NoosfereBook): DiscoverGenreTab[] {
  return [...new Set(book.tags.flatMap((tag) => NOOSFERE_TAGS[tag] ?? []))];
}

/**
 * French SF, fantasy and horror releases from nooSFere: this month's page (and earlier months' when
 * configured) in its order, each book's page read once and kept (a few new ones per pass). Reissues and books with no
 * genre tag are left out; a book with an ISBN becomes its Goodreads edition when one is found.
 */
export async function fetchNoosfereFeed(fetcher: DiscoverFetcher, cache: SourceCache, matcher: TitleMatcher, now: Date): Promise<FeedResult> {
  const listed: NoosfereListed[] = [];
  for (let back = 0; back < NOOSFERE_LIMITS.months; back += 1) {
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    const html = await fetcher.page(noosfereMonthPath(month.getUTCFullYear(), month.getUTCMonth() + 1), NOOSFERE_ORIGIN);
    if (html !== null) listed.push(...parseNoosfereMonth(html).filter((book) => !listed.some((seen) => seen.numLivre === book.numLivre)));
  }
  const kept = await cache.sources(listed.map((book) => noosfereCacheKey(book.numLivre)));
  let read = 0;
  const known: { listed: NoosfereListed; book: NoosfereBook }[] = [];
  for (const entry of listed) {
    let book = kept.get(noosfereCacheKey(entry.numLivre)) as NoosfereBook | undefined;
    if (!book && read < NOOSFERE_LIMITS.bookPagesPerRun) {
      read += 1;
      const html = await fetcher.page(noosfereBookPath(entry.numLivre), NOOSFERE_ORIGIN);
      book = html === null ? { isbn13: null, reissue: false, tags: [] } : parseNoosfereBook(html);
      await cache.saveSource(noosfereCacheKey(entry.numLivre), book, now);
    }
    if (book && !book.reissue && tabsOf(book).length > 0) known.push({ listed: entry, book });
  }
  const withIsbn = known.filter(({ book }) => book.isbn13);
  const resolved = await matcher.resolveIsbns(
    withIsbn.map(({ listed: entry, book }) => ({
      isbn13: book.isbn13!,
      title: entry.title,
      author: entry.author,
      coverUrl: null,
      publishedYear: now.getUTCFullYear(),
    })),
  );
  const byIsbn = new Map(withIsbn.map(({ book }, index) => [book.isbn13!, resolved[index]]));
  const entries: FeedEntry[] = known.flatMap(({ listed: entry, book }, index) => {
    const parsed = byIsbn.get(book.isbn13 ?? '') ?? matcher.titleOnly(entry.title, entry.author);
    return tabsOf(book).map((tab) => ({ book: parsed, tab, rank: index + 1, award: null, votes: null }));
  });
  return { feedKey: NOOSFERE_FEED_KEY, shelf: 'new', language: 'fr', entries, minBooks: 1 };
}
