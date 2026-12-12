import { readFileSync } from 'fs';
import { join } from 'path';

import { describe, expect, it } from 'vitest';

import type { DiscoverFetcher } from './discover-fetcher';
import { GOOGLE_BOOKS_LIMITS, GOOGLE_BOOKS_PUBLISHERS, googleBooksPath } from './discover-google-books.config';
import { readGooglePublisher } from './discover-google-books-feeds';
import { setup } from './discover-refresh.test-helpers';
import { releaseDate, splitReleases } from './discover-releases';
import { parseGoogleVolumes } from './parsers/google-books.parser';

const NOW = Date.parse('2026-12-12T03:30:00Z');
const fixture = (name: string) => readFileSync(join(__dirname, 'test-fixtures', name), 'utf8');

describe('Google Books French releases by publisher', () => {
  it('reads every date form the API writes, the day kept as the publisher wrote it', () => {
    expect(releaseDate('2026-10-22T00:00:00+02:00')).toBe('2026-10-22');
    expect(releaseDate('2026-11-04')).toBe('2026-11-04');
    expect(releaseDate('2026-04')).toBe('2026-04');
    expect(releaseDate('2011')).toBeNull();
    expect(releaseDate('22/10/2026')).toBe('2026-10-22');
    expect(releaseDate('2026-13-01')).toBeNull();
    expect(releaseDate('bientot')).toBeNull();
    expect(releaseDate(null)).toBeNull();
  });

  it('keeps French books with an ISBN-13 and a day or month, leaving other languages and children out', () => {
    const books = parseGoogleVolumes(fixture('google-books-actes-sud.json'), 'Actes Sud');
    expect(books[0]).toEqual({
      isbn13: '9782330229702',
      title: "Nul n'est tenu",
      author: 'Jeanne Benameur',
      publisher: 'Actes Sud',
      coverUrl: expect.stringMatching(/^https:\/\/books\.google\.com\//),
      publishedDate: '2027-01-06',
    });
    const titles = books.map((book) => book.title);
    expect(titles).not.toContain('Maudit Mardi');
    expect(titles).not.toContain('Le figuier');
    expect(titles).toContain('Un canon de chambre noire');
    expect(parseGoogleVolumes(fixture('google-books-actes-sud.json'), 'Actes Sud', true).map((book) => book.title)).toContain('Maudit Mardi');
    expect(parseGoogleVolumes(fixture('google-books-harlequin.json'), 'Harlequin')).toEqual([]);
    const fleuve = parseGoogleVolumes(fixture('google-books-fleuve.json'), 'Fleuve');
    expect(fleuve.find((book) => book.title === 'Labyrinthes')?.publishedDate).toBe('2023-05');
    expect(fleuve.some((book) => book.title === 'Drone')).toBe(false);
    expect(parseGoogleVolumes('{"kind":"books#volumes","totalItems":0}', 'X')).toEqual([]);
    expect(parseGoogleVolumes('<html>', 'X')).toEqual([]);
  });

  it('splits into out in the last 120 days, newest first, and announced, soonest first', () => {
    const books = parseGoogleVolumes(fixture('google-books-actes-sud.json'), 'Actes Sud');
    const { recent, soon } = splitReleases(books, NOW, GOOGLE_BOOKS_LIMITS.maxAgeDays, GOOGLE_BOOKS_LIMITS.maxAheadDays);
    expect(soon.map((book) => book.title)).toEqual(["Nul n'est tenu"]);
    expect(recent.map((book) => book.publishedDate)).toEqual([...recent.map((book) => book.publishedDate)].sort().reverse());
    expect(recent[0].publishedDate).toBe('2026-11-04');
    expect(recent.at(-1)?.title).toBe('Un canon de chambre noire');
    expect(recent.some((book) => book.title === 'Paris en vrac')).toBe(false);
    expect(new Set(recent.map((book) => book.isbn13)).size).toBe(recent.length);
  });

  it('searches one publisher, one inpublisher term per word, newest first, with the key in a header and never in the address', async () => {
    const asked: { path: string; headers?: Record<string, string> }[] = [];
    const fetcher = {
      page: (path: string, origin?: { headers?: Record<string, string> }) => {
        asked.push({ path, headers: origin?.headers });
        return Promise.resolve(fixture('google-books-actes-sud.json'));
      },
    } as unknown as DiscoverFetcher;
    const query = GOOGLE_BOOKS_PUBLISHERS.find((entry) => entry.publisher === 'Actes Sud')!;
    const books = await readGooglePublisher(fetcher, 'secret-key', query);
    expect(asked[0].path).toBe(googleBooksPath('Actes Sud'));
    expect(asked[0].path).toBe('/books/v1/volumes?q=inpublisher%3AActes+inpublisher%3ASud&orderBy=newest&printType=books&maxResults=20');
    expect(asked[0].path).not.toContain('secret-key');
    expect(asked[0].headers).toEqual({ 'x-goog-api-key': 'secret-key' });
    expect(books.length).toBeGreaterThan(10);
  });

  it('is read only once a key is set, a few publishers a night, and fills the new and coming soon feeds of their tabs', async () => {
    const without = setup({});
    await without.service.run(false);
    expect(without.paths.some((path) => path.includes('googleapis.com'))).toBe(false);
    const withKey = setup({ googleBooksKey: 'k' });
    await withKey.service.run(false);
    expect(withKey.paths.filter((path) => path.includes('googleapis.com'))).toHaveLength(GOOGLE_BOOKS_LIMITS.queriesPerNight);
    const feed = (key: string) => withKey.replaced.find((result) => result.feedKey === key);
    expect(feed('gb:new:literary-fiction')?.entries.map((entry) => entry.book.title)).toEqual([
      "La Cour de l'Hiver",
      'Fourth Wing',
      'Les Gardiens de Ji',
    ]);
    expect(feed('gb:new:literary-fiction')?.entries.every((entry) => entry.tab === 'literary-fiction')).toBe(true);
    expect(feed('gb:soon:literary-fiction')).toMatchObject({ shelf: 'soon', entries: [] });
    expect(feed('gb:new:young-adult')?.entries).toEqual([]);
    expect(feed('gb:new:horror')?.entries).toEqual([]);
  }, 60_000);
});
