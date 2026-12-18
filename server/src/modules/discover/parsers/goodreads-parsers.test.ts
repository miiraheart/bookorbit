import { readFileSync } from 'fs';
import { join } from 'path';

import { describe, expect, it } from 'vitest';

import { JURIED_PRIZES } from '../discover.config';
import type { DiscoverFetcher } from '../../goodreads-http/discover-fetcher';
import { fetchChoiceFeed, selectPrizeRows } from '../discover-feeds';
import { parseAwardPage } from './goodreads-award.parser';
import { parseChoiceCategory, parseChoiceIndex } from './goodreads-choice.parser';
import { parseGenreMostRead } from './goodreads-genre.parser';
import { largeCover, parseRating, unescapeJsString } from '../../goodreads-http/parsers/goodreads-page-utils';

const fixture = (name: string) => readFileSync(join(__dirname, '..', 'test-fixtures', name), 'utf8');
const prize = (key: string) => JURIED_PRIZES.find((entry) => entry.key === key)!;

describe('Goodreads page helpers', () => {
  it('reads an escaped tooltip string that JSON.parse would refuse', () => {
    expect(unescapeJsString(String.raw`<a href=\"/x\">it\'s<\/a> \$5\n\u00e9`)).toBe(`<a href="/x">it's</a> $5\né`);
  });

  it('asks for the large cover and drops the placeholder', () => {
    expect(largeCover('https://i.gr-assets.com/books/1778091319i/251060600._SY75_.jpg')).toBe(
      'https://i.gr-assets.com/books/1778091319i/251060600._SY475_.jpg',
    );
    expect(largeCover('https://i.gr-assets.com/nophoto/book/111x148._SX50_.png')).toBeNull();
  });

  it('reads the average and count from the rating line', () => {
    expect(parseRating('4.50 avg rating \u2014 1,524,387 ratings')).toEqual({ avgRating: 4.5, ratingsCount: 1524387 });
    expect(parseRating('3.50 avg rating - 1 rating')).toEqual({ avgRating: 3.5, ratingsCount: 1 });
    expect(parseRating('no rating yet')).toEqual({ avgRating: null, ratingsCount: null });
  });
});

describe('parseGenreMostRead', () => {
  const books = parseGenreMostRead(fixture('genre-most-read-fiction.html'));

  it('lists every book in page order with its id, title and large cover', () => {
    expect(books.map((book) => book.goodreadsId)).toEqual(['214331246', '251172932', '249334199', '238226942', '231127044', '60556912']);
    expect(books[0]).toMatchObject({
      title: 'Sunrise on the Reaping (The Hunger Games)',
      authors: ['Suzanne Collins'],
      coverUrl: 'https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/books/1729085500l/214331246._SY475_.jpg',
      avgRating: 4.5,
      ratingsCount: 1524387,
      publishedYear: 2025,
    });
  });

  it('takes the whole blurb from the tooltip, not the truncated preview', () => {
    expect(books[0].description).toContain("When you've been set up to lose everything you love");
    expect(books[0].description).toContain('far beyond the deadly arena.');
  });
});

describe('Choice Awards pages', () => {
  it('reads the categories of the asked year from its index, whatever their slug shape', () => {
    const links = parseChoiceIndex(fixture('choice-index-2026.html'), 2026);
    expect(links).toContainEqual({ category: 'fantasy', slug: 'readers-favorite-fantasy-books-2026', label: 'Fantasy' });
    expect(links).toContainEqual(expect.objectContaining({ category: 'debut-novel', slug: 'readers-favorite-debut-novel-2026' }));
    expect(links.every((link) => link.slug.endsWith('2026'))).toBe(true);
    expect(parseChoiceIndex(fixture('choice-index-2025.html'), 2025).map((link) => link.category)).toContain('ya-fiction');
  });

  it('marks the winner and keeps the nominees in vote order', () => {
    const nominees = parseChoiceCategory(fixture('choice-fantasy-2026.html'));
    expect(nominees.length).toBe(6);
    expect(nominees[0]).toMatchObject({ goodreadsId: '242380266', title: 'The Midnight Train', authors: ['Matt Haig'], role: 'winner' });
    expect(nominees[0].description).toContain('Wilbur Budd');
    expect(nominees.slice(1).every((book) => book.role === 'nominee' && book.description === null)).toBe(true);
    expect(nominees[1].coverUrl).toMatch(/_SY475_\.jpg$/);
  });
});

describe('Choice feed', () => {
  const fetcher = { page: () => Promise.resolve(fixture('choice-fantasy-2026.html')) } as unknown as DiscoverFetcher;
  const link = { category: 'fantasy', slug: 'readers-favorite-fantasy-books-2026', label: 'Fantasy' };

  it('keeps the nominees marked as such, with the default minimum', async () => {
    const feed = await fetchChoiceFeed(fetcher, 2026, link, true);
    expect(feed.entries.map((entry) => entry.award?.role)).toEqual(['winner', 'nominee', 'nominee', 'nominee', 'nominee', 'nominee']);
    expect(feed.entries[0].award).toEqual({ name: 'Goodreads Choice: Fantasy', year: 2026, role: 'winner' });
    expect(feed.minBooks).toBeUndefined();
  });

  it('keeps only the winner when nominees are off, and accepts that single book', async () => {
    const feed = await fetchChoiceFeed(fetcher, 2026, link, false);
    expect(feed.entries.map((entry) => entry.book.goodreadsId)).toEqual(['242380266']);
    expect(feed.minBooks).toBe(1);
  });
});

describe('juried prize pages', () => {
  it('reads every award line with its year, book and the link to the next page', () => {
    const page = parseAwardPage(fixture('award-booker.html'));
    expect(page.rows[0]).toMatchObject({
      goodreadsId: '241835818',
      title: 'The End of Everything',
      authors: ['M. John Harrison'],
      category: 'Booker Prize',
      year: 2026,
    });
    expect(page.rows[0].coverUrl).toMatch(/241835818\._SY475_\.jpg$/);
    expect(page.nextPath).toBe('/award/show/13-booker-prize?page=2');
  });

  it.each([
    ['another site', 'https://example.com/award/show/13-booker-prize?page=2'],
    ['a protocol-relative link', '//example.com/award/show/13?page=2'],
    ['another Goodreads page', '/book/show/42?page=2'],
  ])('follows no next link to %s', (_, href) => {
    const html = fixture('award-booker.html').replace('href="/award/show/13-booker-prize?page=2" rel="next"', `href="${href}" rel="next"`);
    expect(parseAwardPage(html).nextPath).toBeNull();
  });

  it('keeps French titles on the French prize pages', () => {
    const rows = parseAwardPage(fixture('award-goncourt.html')).rows;
    expect(rows[0]).toMatchObject({ goodreadsId: '251060600', category: 'Prix Goncourt', year: 2026 });
    expect(rows[0].title).toContain('Inconnue du quai de Javel');
  });

  it('keeps only the novel lines of a page that mixes categories', () => {
    const { kept, done } = selectPrizeRows(parseAwardPage(fixture('award-nebula.html')).rows, prize('nebula'), 2017);
    expect(kept.map((row) => row.year)).toEqual([2025, 2024]);
    expect(kept.every((row) => /Novel$/.test(row.category))).toBe(true);
    expect(done).toBe(false);
  });

  it('leaves out longlists and stops once the page reaches years before the window', () => {
    const { kept, done } = selectPrizeRows(parseAwardPage(fixture('award-international-booker.html')).rows, prize('international-booker'), 2017);
    expect(kept.map((row) => row.year)).toEqual([2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017]);
    expect(done).toBe(true);
  });

  it('leaves out the essay and foreign-novel lines of the Femina', () => {
    const { kept } = selectPrizeRows(parseAwardPage(fixture('award-femina.html')).rows, prize('femina'), 2017);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.every((row) => row.category === 'Prix Femina')).toBe(true);
  });
});
