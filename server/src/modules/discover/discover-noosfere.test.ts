import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

import { describe, expect, it } from 'vitest';

import type { DiscoverFetcher } from './discover-fetcher';
import { fetchNoosfereFeed } from './discover-noosfere-feeds';
import { TitleMatcher, type StoredMatch } from './discover-title-matcher';

const NOW = new Date('2026-12-11T03:30:00Z');
const page = (name: string) => readFileSync(join(__dirname, 'test-fixtures', name), 'latin1');

function setup() {
  const paths: string[] = [];
  const sources = new Map<string, unknown>();
  const known = new Map<string, StoredMatch>();
  const fetcher = {
    page: (path: string) => {
      paths.push(path);
      const book = /numlivre=(\d+)$/.exec(path)?.[1];
      const name = book ? `noosfere-book-${book}.html` : 'noosfere-month.html';
      if (path.startsWith('/book/auto_complete')) return Promise.resolve('[]');
      return Promise.resolve(existsSync(join(__dirname, 'test-fixtures', name)) ? page(name) : null);
    },
  } as unknown as DiscoverFetcher;
  const cache = {
    sources: (keys: readonly string[]) => Promise.resolve(new Map(keys.filter((key) => sources.has(key)).map((key) => [key, sources.get(key)]))),
    saveSource: (key: string, data: unknown) => {
      sources.set(key, data);
      return Promise.resolve();
    },
  };
  const store = {
    matches: (keys: readonly string[]) => Promise.resolve(new Map(keys.filter((key) => known.has(key)).map((key) => [key, known.get(key)!]))),
    saveMatch: (key: string, goodreadsId: string | null, now: Date) => {
      known.set(key, { goodreadsId, checkedAt: now });
      return Promise.resolve();
    },
  };
  return { fetcher, cache, sources, paths, matcher: new TitleMatcher(fetcher, store, () => NOW.getTime()) };
}

describe('nooSFere new releases', () => {
  it("reads this month's page and at most two new book pages, keeping each, and leaves reissues and untagged books out", async () => {
    const { fetcher, cache, sources, paths, matcher } = setup();
    const feed = await fetchNoosfereFeed(fetcher, cache, matcher, NOW);
    expect(paths[0]).toBe('/livres/parutions.asp?interv=mois');
    expect(paths.filter((path) => path.includes('niourf.asp'))).toHaveLength(2);
    expect(sources.size).toBe(2);
    expect(feed).toMatchObject({ feedKey: 'ns:new:fr', shelf: 'new', language: 'fr', minBooks: 1 });
    expect(feed.entries.map((entry) => [entry.book.title, entry.tab])).toEqual([['La Bataille de Cerimis', 'fantasy']]);
    expect(paths.filter((path) => path.startsWith('/book/auto_complete'))).toEqual(['/book/auto_complete?format=json&q=9782382020708']);
  });

  it('keeps the ISBN of a book Goodreads does not know only when it is a French one', async () => {
    const { matcher } = setup();
    const listed = (isbn13: string) => ({ isbn13, title: isbn13, author: 'A. Writer', coverUrl: null, publishedYear: 2026 });
    const books = await matcher.resolveIsbns([listed('9781529959000'), listed('9782382020708'), listed('9791038139145')]);
    expect(books.map((book) => book.isbn13)).toEqual([undefined, '9782382020708', '9791038139145']);
  });

  it('reads a kept book page never again, and the next two the slot after', async () => {
    const { fetcher, cache, paths, matcher } = setup();
    await fetchNoosfereFeed(fetcher, cache, matcher, NOW);
    const first = paths.filter((path) => path.includes('niourf.asp'));
    paths.length = 0;
    await fetchNoosfereFeed(fetcher, cache, matcher, NOW);
    const second = paths.filter((path) => path.includes('niourf.asp'));
    expect(second).toEqual(['/livres/niourf.asp?numlivre=2146646443', '/livres/niourf.asp?numlivre=2146646026']);
    expect(second.some((path) => first.includes(path))).toBe(false);
    const feed = await fetchNoosfereFeed(fetcher, cache, matcher, NOW);
    expect(feed.entries.map((entry) => entry.book.title)).toEqual(['La Bataille de Cerimis', 'Le Dieu des flammes']);
  });
});
