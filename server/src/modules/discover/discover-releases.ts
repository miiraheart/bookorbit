import type { DiscoverGenreTab, DiscoverShelf } from '@bookorbit/types';

import type { FeedEntry, FeedResult } from './discover-feeds';
import type { SourceCache } from './discover-noosfere-feeds';
import type { TitleMatcher } from './discover-title-matcher';

const DAY = 24 * 60 * 60 * 1000;

/** A French book a publisher announced, with the day (or month) it comes out. */
export interface DatedRelease {
  isbn13: string;
  title: string;
  author: string;
  publisher: string;
  coverUrl: string | null;
  /** `YYYY-MM-DD`, or `YYYY-MM` when only the month is known. */
  publishedDate: string;
}

/** What one publisher query gave, kept between runs so a night reads only a few publishers. */
export interface CachedReleases {
  fetchedAt: string;
  books: (DatedRelease & { tab: DiscoverGenreTab })[];
}

/**
 * A release date as sources write it: `2026-10-22T00:00:00+02:00`, `2026-11-04`, `2026-04`, `2011`, or
 * `22/10/2026`. The day stays the publisher's calendar day; a bare year is too vague and gives null.
 */
export function releaseDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const french = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  const iso = french ? `${french[3]}-${french[2]}-${french[1]}` : text;
  const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?(?:$|T)/.exec(iso);
  if (!match) return null;
  const date = match[3] ? `${match[1]}-${match[2]}-${match[3]}` : `${match[1]}-${match[2]}`;
  return Number.isNaN(releaseTime(date)) ? null : date;
}

/** The release as a UTC midnight; a month counts from its first day. */
export function releaseTime(date: string): number {
  return Date.parse(date.length === 7 ? `${date}-01T00:00:00Z` : `${date}T00:00:00Z`);
}

export function isIsbn13(value: unknown): value is string {
  return typeof value === 'string' && /^97[89]\d{10}$/.test(value);
}

/** Out in the last `maxAgeDays` (newest first), and still to come within `maxAheadDays` (soonest first), each ISBN once. */
export function splitReleases<T extends DatedRelease>(
  books: readonly T[],
  now: number,
  maxAgeDays: number,
  maxAheadDays: number,
): { recent: T[]; soon: T[] } {
  const today = Date.parse(new Date(now).toISOString().slice(0, 10));
  const unique = [...new Map(books.map((book) => [book.isbn13, book])).values()];
  const at = (book: T) => releaseTime(book.publishedDate);
  const recent = unique.filter((book) => at(book) <= today && today - at(book) <= maxAgeDays * DAY).sort((a, b) => at(b) - at(a));
  const soon = unique.filter((book) => at(book) > today && at(book) - today <= maxAheadDays * DAY).sort((a, b) => at(a) - at(b));
  return { recent, soon };
}

/** The `count` keys whose copy is missing or oldest, leaving out copies younger than `freshDays`. */
export async function stalestKeys(cache: SourceCache, keys: readonly string[], count: number, now: number, freshDays: number): Promise<string[]> {
  const kept = await cache.sources(keys);
  const age = (key: string) => {
    const fetchedAt = Date.parse((kept.get(key) as Partial<CachedReleases> | undefined)?.fetchedAt ?? '');
    return Number.isNaN(fetchedAt) ? Number.POSITIVE_INFINITY : now - fetchedAt;
  };
  return keys
    .filter((key) => age(key) >= freshDays * DAY)
    .sort((a, b) => age(b) - age(a))
    .slice(0, count);
}

/** Every kept book of these cache keys, in key order. */
export async function keptReleases(cache: SourceCache, keys: readonly string[]): Promise<CachedReleases['books']> {
  const kept = await cache.sources(keys);
  return keys.flatMap((key) => {
    const books = (kept.get(key) as Partial<CachedReleases> | undefined)?.books;
    return Array.isArray(books) ? books : [];
  });
}

/** A shelf feed of releases in the given order, each book its Goodreads edition when its ISBN finds one. */
export async function releaseFeed(
  feedKey: string,
  shelf: Extract<DiscoverShelf, 'new' | 'soon'>,
  books: readonly (DatedRelease & { tab: DiscoverGenreTab })[],
  matcher: TitleMatcher,
): Promise<FeedResult> {
  const resolved = await matcher.resolveIsbns(books.map((book) => ({ ...book, publishedYear: Number(book.publishedDate.slice(0, 4)) })));
  const entries: FeedEntry[] = books.map((book, index) => ({
    book: { ...resolved[index], releaseDate: book.publishedDate, publisher: book.publisher.slice(0, 200) || null },
    tab: book.tab,
    rank: index + 1,
    award: null,
    votes: null,
  }));
  return { feedKey, shelf, language: 'fr', entries, minBooks: 0 };
}
