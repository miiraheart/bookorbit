import { readFileSync } from 'fs';
import { join } from 'path';

import { describe, expect, it } from 'vitest';

import { APPLE_CHARTS } from './discover-apple.config';
import { fetchAppleChartFeed } from './discover-apple-feeds';
import { DiscoverChallengeError, type DiscoverFetcher } from './discover-fetcher';
import { DiscoverFrenchPass } from './discover-french-pass';
import { TitleMatcher, type StoredMatch } from './discover-title-matcher';
import { isFrenchIsbn, parseAppleChart } from './parsers/apple-chart.parser';

const fixture = (name: string) => readFileSync(join(__dirname, 'test-fixtures', name), 'utf8');
const NOW = Date.parse('2026-12-11T03:30:00Z');
const NO_CACHE = { sources: () => Promise.resolve(new Map()), saveSource: () => Promise.resolve() };
const fantasy = APPLE_CHARTS.find((chart) => chart.tab === 'fantasy')!;

function setup(answer: (path: string) => string | null | Error) {
  const paths: string[] = [];
  const known = new Map<string, StoredMatch>();
  const fetcher = {
    requests: 0,
    page: (path: string) => {
      paths.push(path);
      const body = answer(path);
      return body instanceof Error ? Promise.reject(body) : Promise.resolve(body);
    },
  } as unknown as DiscoverFetcher;
  const store = {
    matches: (keys: readonly string[]) => Promise.resolve(new Map(keys.filter((key) => known.has(key)).map((key) => [key, known.get(key)!]))),
    saveMatch: (key: string, goodreadsId: string | null, now: Date) => {
      known.set(key, { goodreadsId, checkedAt: now });
      return Promise.resolve();
    },
  };
  return { fetcher, paths, matcher: new TitleMatcher(fetcher, store, () => NOW) };
}

const festin = (path: string) =>
  path === '/book/auto_complete?format=json&q=9791038139145'
    ? fixture('autocomplete-festin.json')
    : path.startsWith('/book/auto_complete')
      ? '[]'
      : null;

describe('Apple Books France charts', () => {
  it('reads each book with its EAN from the cover file name and a large cover', () => {
    const books = parseAppleChart(fixture('apple-fr-fantasy.json'));
    expect(books).toHaveLength(25);
    expect(books[0]).toMatchObject({
      appleId: '6788566476',
      title: 'Les couronnes de glace',
      author: 'Céline Badaroux & Krista Street',
      isbn13: '9791038139145',
      publishedYear: 2026,
    });
    expect(books[0].coverUrl).toMatch(/^https:\/\/is\d-ssl\.mzstatic\.com\/.+\/600x600bb\.jpg$/);
    expect(books[1].isbn13).toBe('9782017349563');
    expect(books.find((book) => book.title === 'House of Sky and Breath')?.isbn13).toBeNull();
    expect(parseAppleChart('<html></html>')).toEqual([]);
  });

  it('tells a French ISBN (978-2, 979-10) from any other', () => {
    expect([isFrenchIsbn('9782017349563'), isFrenchIsbn('9791038139145'), isFrenchIsbn('9781529959000'), isFrenchIsbn(null)]).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it('keeps only the French books of a chart in order, each its Goodreads French edition when the ISBN finds one', async () => {
    const { fetcher, paths, matcher } = setup((path) => (path.startsWith('/fr/rss/') ? fixture('apple-fr-fantasy.json') : festin(path)));
    const feed = await fetchAppleChartFeed(fetcher, fantasy, matcher);
    expect(paths[0]).toBe('/fr/rss/toppaidebooks/limit=25/genre=10044/json');
    expect(feed).toMatchObject({ feedKey: 'ap:chart:fr:fantasy', shelf: 'chart', language: 'fr', snapshot: true, minBooks: 1 });
    expect(feed.entries).toHaveLength(15);
    expect(feed.entries.map((entry) => entry.rank)).toEqual([...Array(15).keys()].map((index) => index + 1));
    expect(feed.entries[0].book).toMatchObject({ goodreadsId: '223329896', source: 'goodreads', title: 'Les couronnes de glace' });
    expect(feed.entries[0].book.coverUrl).toMatch(/mzstatic\.com/);
    expect(feed.entries[1].book).toMatchObject({ source: 'title', title: 'Fury Bound - The Wolves of Ruin Tome 2 (Édition Française)' });
    expect(feed.entries[1].book.isbn13).toBe('9782017349563');
    expect(feed.entries[0].book.isbn13).toBeUndefined();
    expect(feed.entries.some((entry) => entry.book.title === 'Katabasis' || entry.book.title === 'House of Sky and Breath')).toBe(false);
  });

  it('stops only the Apple charts when Apple serves a challenge, and the whole pass on a Goodreads one', async () => {
    const stored: string[] = [];
    const feed = async (key: string, load: () => Promise<unknown>) => {
      await load();
      return stored.push(key) > 0;
    };
    const apple = setup((path) => (path.startsWith('/fr/rss/') ? new DiscoverChallengeError(path, 'itunes.apple.com') : null));
    await expect(new DiscoverFrenchPass(apple.fetcher, apple.matcher, NO_CACHE, feed).apple('2026-12-10')).resolves.toBeUndefined();
    expect(apple.paths).toHaveLength(1);
    const goodreads = setup((path) => (path.startsWith('/fr/rss/') ? fixture('apple-fr-fantasy.json') : new DiscoverChallengeError(path)));
    await expect(new DiscoverFrenchPass(goodreads.fetcher, goodreads.matcher, NO_CACHE, feed).apple('2026-12-10')).rejects.toBeInstanceOf(
      DiscoverChallengeError,
    );
    expect(stored).toEqual([]);
  });
});
