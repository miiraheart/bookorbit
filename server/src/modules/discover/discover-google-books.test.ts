import { readFileSync } from 'fs';
import { join } from 'path';

import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { DiscoverThrottledError, type DiscoverFetcher } from './discover-fetcher';
import { GOOGLE_BOOKS_LIMITS, GOOGLE_BOOKS_QUERIES, googleBooksPath } from './discover-google-books.config';
import { fetchGoogleBooksFeed } from './discover-google-books-feeds';
import { setup } from './discover-refresh.test-helpers';
import { TitleMatcher, type StoredMatch } from './discover-title-matcher';
import { parseGoogleVolumes } from './parsers/google-books.parser';

const NOW = Date.parse('2026-12-11T03:30:00Z');
const fixture = readFileSync(join(__dirname, 'test-fixtures', 'google-books-fantasy-fr.json'), 'utf8');
/** The fixture's volumes padded to a full page with volumes that have no ISBN, so another page may follow. */
const fullPage = (() => {
  const data = JSON.parse(fixture) as { items: unknown[] };
  const filler = [...Array(GOOGLE_BOOKS_LIMITS.maxResults - data.items.length).keys()].map((n) => ({ volumeInfo: { title: `Sans ISBN ${n}` } }));
  return JSON.stringify({ ...data, totalItems: 1000, items: [...data.items, ...filler] });
})();

function fetcherAnswering(googlePage: (startIndex: number) => string | null | Error, known = new Map<string, StoredMatch>()) {
  const asked: { path: string; headers?: Record<string, string> }[] = [];
  const fetcher = {
    page: (path: string, origin?: { headers?: Record<string, string> }) => {
      asked.push({ path, headers: origin?.headers });
      if (!path.startsWith('/books/v1/')) return Promise.resolve('[]');
      const answer = googlePage(Number(new URL(`https://x${path}`).searchParams.get('startIndex')));
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  } as unknown as DiscoverFetcher;
  const store = { matches: () => Promise.resolve(known), saveMatch: () => Promise.resolve() };
  return { asked, fetcher, matcher: new TitleMatcher(fetcher, store, () => NOW) };
}

describe('Google Books French new releases', () => {
  it('keeps French ISBNs published to the day or month within 120 days, with an https cover', () => {
    const books = parseGoogleVolumes(fixture, NOW, 120);
    expect(books.map((book) => [book.title, book.isbn13, book.publishedDate])).toEqual([
      ["La Cour de l'Hiver", '9791038139428', '2026-11-20'],
      ['Les Gardiens de Ji', '9782382020708', '2026-10'],
    ]);
    expect(books[0]).toMatchObject({ author: 'Céline Badaroux', publishedYear: 2026 });
    expect(books[0].coverUrl).toBe('https://books.google.com/books/content?id=gbRecentFr1&printsec=frontcover&img=1&zoom=1&source=gbs_api');
    expect(parseGoogleVolumes('{"kind":"books#volumes","totalItems":0}', NOW, 120)).toEqual([]);
    const timed = JSON.stringify({
      items: [
        {
          volumeInfo: {
            title: 'Le Jour des morts',
            publishedDate: '2026-10-07T00:00:00+02:00',
            industryIdentifiers: [{ type: 'ISBN_13', identifier: '9782266331234' }],
          },
        },
      ],
    });
    expect(parseGoogleVolumes(timed, NOW, 120).map((book) => book.publishedDate)).toEqual(['2026-10-07']);
    expect(parseGoogleVolumes('<html>', NOW, 120)).toEqual([]);
  });

  it('asks in French words, since the API answers a subject search in English whatever the language asked', () => {
    expect(new Set(GOOGLE_BOOKS_QUERIES.map((query) => query.tab)).size).toBe(GOOGLE_BOOKS_QUERIES.length);
    for (const query of GOOGLE_BOOKS_QUERIES) expect(query.words).not.toMatch(/subject:/);
    const path = new URL(`https://www.googleapis.com${googleBooksPath('roman policier', 20)}`);
    expect(Object.fromEntries(path.searchParams)).toEqual({
      q: 'roman policier',
      langRestrict: 'fr',
      orderBy: 'newest',
      printType: 'books',
      maxResults: '20',
      startIndex: '20',
    });
  });

  it('asks one search per tab in French, newest first, with the key in a header and never in the address', async () => {
    const { asked, fetcher, matcher } = fetcherAnswering(() => fullPage);
    const feed = await fetchGoogleBooksFeed(fetcher, 'secret-key', GOOGLE_BOOKS_QUERIES[0], matcher, NOW);
    const googlePaths = asked.map((ask) => ask.path).filter((path) => path.startsWith('/books/v1/'));
    expect(googlePaths).toEqual([0, 20, 40].map((start) => googleBooksPath(GOOGLE_BOOKS_QUERIES[0].words, start)));
    expect(asked[0].path).toContain('langRestrict=fr');
    expect(asked[0].path).toContain('orderBy=newest');
    expect(asked[0].path).not.toContain('secret-key');
    expect(asked[0].headers).toEqual({ 'x-goog-api-key': 'secret-key' });
    expect(feed).toMatchObject({ feedKey: 'gb:new:fantasy', shelf: 'new', language: 'fr' });
    // The same two books on every page count once.
    expect(feed.entries.map((entry) => entry.book.title)).toEqual(["La Cour de l'Hiver", 'Les Gardiens de Ji']);
    expect(feed.entries.map((entry) => entry.rank)).toEqual([1, 2]);
  });

  it('stops at a page shorter than a full one, or at the last result', async () => {
    const short = fetcherAnswering(() => fixture);
    const feed = await fetchGoogleBooksFeed(short.fetcher, 'k', GOOGLE_BOOKS_QUERIES[0], short.matcher, NOW);
    expect(short.asked.filter((ask) => ask.path.startsWith('/books/v1/'))).toHaveLength(1);
    expect(feed.entries.map((entry) => entry.book.title)).toEqual(["La Cour de l'Hiver", 'Les Gardiens de Ji']);

    const lastAtTwenty = JSON.stringify({ ...JSON.parse(fullPage), totalItems: GOOGLE_BOOKS_LIMITS.maxResults * 2 });
    const twoPages = fetcherAnswering(() => lastAtTwenty);
    await fetchGoogleBooksFeed(twoPages.fetcher, 'k', GOOGLE_BOOKS_QUERIES[0], twoPages.matcher, NOW);
    expect(twoPages.asked.filter((ask) => ask.path.startsWith('/books/v1/'))).toHaveLength(2);
  });

  it('keeps the pages already read when a later page fails, but not when the first does or the source must stop', async () => {
    const warnings: string[] = [];
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation((line: unknown) => void warnings.push(String(line)));
    for (const failure of [null, new Error('HTTP 500 on /books/v1/volumes')]) {
      const later = fetcherAnswering((start) => (start === 0 ? fullPage : failure));
      const feed = await fetchGoogleBooksFeed(later.fetcher, 'k', GOOGLE_BOOKS_QUERIES[0], later.matcher, NOW);
      expect(feed.entries.map((entry) => entry.book.title)).toEqual(["La Cour de l'Hiver", 'Les Gardiens de Ji']);
      expect(later.asked.filter((ask) => ask.path.startsWith('/books/v1/'))).toHaveLength(2);
    }
    warn.mockRestore();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(
      /^\[discover\.google_books\] \[fail\] tab=fantasy startIndex=20 durationMs=\d+ errorClass=Error error="HTTP 500 on \/books\/v1\/volumes" - later page failed, kept earlier pages$/,
    );
    const first = fetcherAnswering(() => null);
    await expect(fetchGoogleBooksFeed(first.fetcher, 'k', GOOGLE_BOOKS_QUERIES[0], first.matcher, NOW)).rejects.toThrow(
      'no Google Books answer for fantasy',
    );
    const throttled = fetcherAnswering((start) =>
      start === 0 ? fullPage : new DiscoverThrottledError('/books/v1/volumes', 429, 'www.googleapis.com'),
    );
    await expect(fetchGoogleBooksFeed(throttled.fetcher, 'k', GOOGLE_BOOKS_QUERIES[0], throttled.matcher, NOW)).rejects.toThrow(
      DiscoverThrottledError,
    );
  });

  it('counts once a book whose two editions are the same Goodreads book', async () => {
    const sameBook: StoredMatch = { goodreadsId: '42', checkedAt: new Date(NOW) };
    const known = new Map([
      ['isbn:9791038139428', sameBook],
      ['isbn:9782382020708', sameBook],
    ]);
    const editions = fetcherAnswering(() => fixture, known);
    const feed = await fetchGoogleBooksFeed(editions.fetcher, 'k', GOOGLE_BOOKS_QUERIES[0], editions.matcher, NOW);
    expect(feed.entries.map((entry) => [entry.rank, entry.book.goodreadsId])).toEqual([[1, '42']]);
  });

  it('is read only once a key is set', async () => {
    const without = setup({});
    await without.service.run(false);
    expect(without.paths.some((path) => path.includes('googleapis.com'))).toBe(false);
    const withKey = setup({
      googleBooksKey: 'k',
      override: (path) => (path.startsWith('https://www.googleapis.com/') ? { status: 200, body: fullPage } : null),
    });
    await withKey.service.run(false);
    expect(withKey.paths.filter((path) => path.includes('googleapis.com'))).toHaveLength(GOOGLE_BOOKS_QUERIES.length * GOOGLE_BOOKS_LIMITS.pages);
    expect(withKey.replaced.find((feed) => feed.feedKey === 'gb:new:horror')?.entries.length).toBe(2);
  }, 60_000);
});
