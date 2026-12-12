import { createHash } from 'crypto';

import { DISCOVER_MATCHING } from './discover-french.config';
import { DiscoverChallengeError, DiscoverThrottledError, hasChallengeMarkers, type DiscoverFetcher } from './discover-fetcher';
import { DiscoverPausedError } from './discover-pace';
import { parseAutocomplete, type AutocompleteBook } from './parsers/goodreads-autocomplete.parser';
import type { ParsedBook } from './parsers/goodreads-page-utils';
import type { WikiWinner } from './parsers/wikipedia-prize.parser';

/** Names compared loosely: no accents, case or punctuation. */
export function fold(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** A winner's lasting key: its title and its author's last name. */
export function matchKey(winner: Pick<WikiWinner, 'title' | 'author'>): string {
  const last =
    fold(winner.author.split(/\s+et\s+|,/)[0])
      .split(' ')
      .pop() ?? '';
  return `t:${fold(winner.title)}|${last}`.slice(0, 290);
}

/** A hit is the winner when the titles agree (one may add a subtitle) and one of its author's names is in the winner's author line. */
export function sameBook(winner: Pick<WikiWinner, 'title' | 'author'>, hit: AutocompleteBook): boolean {
  const want = fold(winner.title);
  const got = fold(hit.bareTitle);
  const [shorter, longer] = want.length <= got.length ? [want, got] : [got, want];
  const titleOk = want === got || (shorter.length >= 6 && shorter.length >= 0.6 * longer.length && longer.startsWith(shorter));
  const names = new Set(
    fold(winner.author)
      .split(' ')
      .filter((word) => word.length >= 3),
  );
  const authorOk = hit.authors.some((name) =>
    fold(name)
      .split(' ')
      .some((word) => word.length >= 3 && names.has(word)),
  );
  return titleOk && authorOk;
}

/** A winner no Goodreads book is known for: kept by title and author, under a short id made from its match key. */
export function unmatchedBook(winner: Pick<WikiWinner, 'title' | 'author'>): ParsedBook {
  return {
    goodreadsId: `t:${createHash('sha1').update(matchKey(winner)).digest('hex').slice(0, 32)}`,
    source: 'title',
    title: winner.title,
    authors: [winner.author],
    coverUrl: null,
    description: null,
    avgRating: null,
    ratingsCount: null,
    publishedYear: null,
  };
}

/** A book a store lists by ISBN, with its own title, author and cover. */
export interface IsbnBook {
  isbn13: string;
  title: string;
  author: string;
  coverUrl: string | null;
  publishedYear: number | null;
}

export const isbnKey = (book: Pick<IsbnBook, 'isbn13'>) => `isbn:${book.isbn13}`;

export interface StoredMatch {
  goodreadsId: string | null;
  checkedAt: Date;
  workId?: string | null;
}

export interface MatchStore {
  matches(keys: readonly string[]): Promise<Map<string, StoredMatch>>;
  saveMatch(key: string, goodreadsId: string | null, now: Date, workId?: string | null): Promise<void>;
}

/**
 * Finds the Goodreads book of a prize winner known by title and author: a cached answer first, else
 * one autocomplete request through the run's paced session, within a per-run budget. A miss is kept
 * and tried again after 30 days; a winner the budget did not reach stays unmatched until a later run.
 */
export class TitleMatcher {
  private lookups = 0;
  /** Goodreads paused or refused a lookup: the rest of the run stores its books unmatched, matched on a later run. */
  private refused: Error | null = null;

  constructor(
    private readonly fetcher: DiscoverFetcher,
    private readonly store: MatchStore,
    private readonly now: () => number,
    private readonly budget: number = DISCOVER_MATCHING.lookupsPerRun,
  ) {}

  get used(): number {
    return this.lookups;
  }

  /** Why Goodreads stopped answering this run's lookups, if it did. */
  get stoppedBy(): Error | null {
    return this.refused;
  }

  async resolve(winners: readonly Pick<WikiWinner, 'title' | 'author'>[]): Promise<ParsedBook[]> {
    const known = await this.store.matches(winners.map(matchKey));
    const books: ParsedBook[] = [];
    for (const winner of winners) books.push(await this.one(winner, known.get(matchKey(winner))));
    return books;
  }

  /**
   * Books known by ISBN (a store's chart): the Goodreads edition with that ISBN, by the same cached and
   * budgeted autocomplete; a book without a Goodreads edition stays as its title, author and cover.
   */
  async resolveIsbns(books: readonly IsbnBook[]): Promise<ParsedBook[]> {
    const known = await this.store.matches(books.map(isbnKey));
    const resolved: ParsedBook[] = [];
    for (const book of books) {
      const found = await this.lookup(isbnKey(book), known.get(isbnKey(book)), book.isbn13, () => true);
      const own: ParsedBook = { ...unmatchedBook(book), coverUrl: book.coverUrl, publishedYear: book.publishedYear, isbn13: book.isbn13 };
      resolved.push(found ? { ...own, ...found, title: book.title, coverUrl: book.coverUrl ?? found.coverUrl ?? null, source: 'goodreads' } : own);
    }
    return resolved;
  }

  /** A book a source names by title and author only. */
  titleOnly(title: string, author: string): ParsedBook {
    return unmatchedBook({ title, author });
  }

  private async one(winner: Pick<WikiWinner, 'title' | 'author'>, known: StoredMatch | undefined): Promise<ParsedBook> {
    const found = await this.lookup(matchKey(winner), known, `${winner.title} ${winner.author}`, (hit) => sameBook(winner, hit));
    return found ? { ...unmatchedBook(winner), ...found, source: 'goodreads' } : unmatchedBook(winner);
  }

  /** The Goodreads book for a key: its kept id, or the hit asked once (budget allowing) and kept; null when unknown. */
  private async lookup(
    key: string,
    known: StoredMatch | undefined,
    query: string,
    accept: (hit: AutocompleteBook) => boolean,
  ): Promise<Partial<AutocompleteBook> | null> {
    if (known?.goodreadsId) return { goodreadsId: known.goodreadsId };
    const fresh = known && this.now() - known.checkedAt.getTime() < DISCOVER_MATCHING.retryMissAfterMs;
    if (fresh || this.refused || this.lookups >= this.budget) return null;
    this.lookups += 1;
    const path = `/book/auto_complete?format=json&q=${encodeURIComponent(query)}`;
    let body: string | null;
    try {
      body = await this.fetcher.page(path);
    } catch (err) {
      if (!(err instanceof DiscoverPausedError || err instanceof DiscoverChallengeError || err instanceof DiscoverThrottledError)) throw err;
      this.refused = err;
      return null;
    }
    const hits = body === null ? [] : parseAutocomplete(body);
    if (body !== null && hits.length === 0 && hasChallengeMarkers(body)) {
      this.refused = new DiscoverChallengeError(path);
      return null;
    }
    const hit = hits.find(accept) ?? null;
    await this.store.saveMatch(key, hit?.goodreadsId ?? null, new Date(this.now()), hit?.workId ?? null);
    return hit;
  }
}
