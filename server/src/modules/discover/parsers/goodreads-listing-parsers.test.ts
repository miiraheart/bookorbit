import { readFileSync } from 'fs';
import { join } from 'path';

import { describe, expect, it } from 'vitest';

import { parsePopularByDate } from './goodreads-dated.parser';
import { parseGenreMostRead } from './goodreads-genre.parser';
import { parseListTag } from './goodreads-list-tag.parser';
import { largeCover, parseCount, parseRating, parseVotes, safeCover } from '../../goodreads-http/parsers/goodreads-page-utils';
import { parseShelfPage } from './goodreads-shelf.parser';
import { parseListHeader, parseRankedTable } from '../../goodreads-http/parsers/goodreads-table.parser';

const fixture = (name: string) => readFileSync(join(__dirname, '..', 'test-fixtures', name), 'utf8');

describe('Goodreads listing helpers', () => {
  it('reads a rating line that prints the label first, as shelf pages do', () => {
    expect(parseRating('avg rating 4.47 - 11,949,548 ratings - published 1997')).toEqual({ avgRating: 4.47, ratingsCount: 11949548 });
  });

  it('keeps covers only from the Goodreads image hosts over https', () => {
    expect(largeCover('https://i.gr-assets.com/images/S/books/1i/2._SX98_.jpg')).toBe('https://i.gr-assets.com/images/S/books/1i/2._SY475_.jpg');
    expect(safeCover('https://m.media-amazon.com/images/S/compressed.photo.goodreads.com/books/1i/2.jpg')).not.toBeNull();
    expect(largeCover('http://i.gr-assets.com/x._SX98_.jpg')).toBeNull();
    expect(largeCover('https://evil.example/x._SX98_.jpg')).toBeNull();
    expect(safeCover('https://gr-assets.com.evil.example/x.jpg')).toBeNull();
    expect(safeCover('javascript:alert(1)')).toBeNull();
    expect(
      parseListTag(
        '<div class="listRowsFull"><div class="cell"><div class="listImgs"><img src="https://evil.example/a.jpg"></div><a class="listTitle" href="/list/show/3.X">X</a></div></div>',
      )[0].covers,
    ).toEqual([]);
  });

  it('reads list votes and chart readers', () => {
    expect(parseVotes('score: 4,604,037, and 46,779 people voted')).toBe(46779);
    expect(parseVotes('29,764 people read it')).toBe(29764);
    expect(parseVotes('no count here')).toBeNull();
    expect(parseCount('4,906')).toBe(4906);
    expect(parseCount(undefined)).toBeNull();
  });
});

describe('most read charts', () => {
  it('reads the site-wide weekly chart: 50 books in order, with readers, rating and year', () => {
    const { books, nextPath } = parseRankedTable(fixture('chart-most-read-week.html'));
    expect(books).toHaveLength(50);
    expect(books.map((book) => book.rank)).toEqual(Array.from({ length: 50 }, (_, index) => index + 1));
    expect(books[0]).toMatchObject({
      goodreadsId: '251612960',
      title: 'Peculiar Stars',
      authors: ['Rebecca Yarros'],
      avgRating: 4.66,
      ratingsCount: 80979,
      publishedYear: 2026,
      votes: 29764,
      description: null,
    });
    expect(books[0].coverUrl).toMatch(/251612960\._SY475_\.jpg$/);
    expect(books.every((book) => book.authors.length > 0 && book.avgRating !== null && book.ratingsCount !== null)).toBe(true);
    expect(nextPath).toBeNull();
  });

  it('reads the France monthly chart the same way', () => {
    const { books } = parseRankedTable(fixture('chart-most-read-fr-month.html'));
    expect(books).toHaveLength(50);
    expect(books[0]).toMatchObject({ goodreadsId: '214331246', title: 'Sunrise on the Reaping', authors: ['Suzanne Collins'], rank: 1, votes: 1587 });
  });
});

describe('public lists', () => {
  it('reads a list page: ranked books with their votes and the link to the next page', () => {
    const html = fixture('list-show-best-books.html');
    const { books, nextPath } = parseRankedTable(html);
    expect(books).toHaveLength(30);
    expect(books[0]).toMatchObject({
      goodreadsId: '2767052',
      title: 'The Hunger Games (The Hunger Games, #1)',
      authors: ['Suzanne Collins'],
      avgRating: 4.36,
      ratingsCount: 10421122,
      rank: 1,
      votes: 46779,
    });
    expect(nextPath).toBe('/list/show/1.Best_Books_Ever?page=2');
    expect(parseListHeader(html)).toEqual({ title: 'Best Books Ever', bookCount: 80467, voters: 300085 });
  });

  it('keeps the places of a second page', () => {
    const { books } = parseRankedTable(fixture('list-show-best-books-page2.html'));
    expect(books.map((book) => [book.rank, book.title])).toEqual([
      [101, 'The Stranger'],
      [102, expect.any(String)],
      [103, expect.any(String)],
    ]);
  });

  it('follows no next link off the same list', () => {
    const page = (href: string) => `<table class="tableList"></table><a class="next_page" rel="next" href="${href}">next</a>`;
    expect(parseRankedTable(page('//evil.example/list/show/1?page=2')).nextPath).toBeNull();
    expect(parseRankedTable(page('/list/comments/1.Best_Books_Ever?page=2')).nextPath).toBeNull();
    expect(parseRankedTable(page('/list/show/1.Best_Books_Ever?page=2&x=1')).nextPath).toBeNull();
  });

  it('reads a genre list catalogue: 30 lists with size, voters and four covers each', () => {
    const lists = parseListTag(fixture('list-tag-fantasy.html'));
    expect(lists).toHaveLength(30);
    expect(lists[0]).toMatchObject({
      id: '50',
      path: '/list/show/50.The_Best_Epic_Fantasy_fiction_',
      title: 'The Best Epic Fantasy (fiction)',
      bookCount: 4906,
      voters: 27250,
    });
    expect(lists.every((list) => list.covers.length === 4 && list.covers.every((src) => src.startsWith('https://')))).toBe(true);
  });

  it('skips catalogue links that are not a plain list page', () => {
    const html = `<div class="listRowsFull"><div class="cell"><a class="listTitle" href="https://evil.example/list/show/9">Bad</a></div>
      <div class="cell"><a class="listTitle" href="/list/show/12.Good">Good</a><div class="listFullDetails">10 books - 2 voters</div></div></div>`;
    expect(parseListTag(html)).toEqual([{ id: '12', path: '/list/show/12.Good', title: 'Good', bookCount: 10, voters: 2, covers: [] }]);
  });
});

describe('genre pages', () => {
  it('reads new releases with the genre page parser, blurb included', () => {
    const books = parseGenreMostRead(fixture('new-releases-fantasy.html'));
    expect(books).toHaveLength(30);
    expect(books[0]).toMatchObject({
      goodreadsId: '247655090',
      title: 'The Last King of Faerie (The Wicked Powers, #1)',
      authors: ['Cassandra Clare'],
    });
    expect(books.every((book) => book.description && book.publishedYear && book.avgRating !== null)).toBe(true);
  });

  it('reads the all-time popular shelf, with the rating line printed label first', () => {
    const books = parseShelfPage(fixture('popular-shelf-fantasy.html'));
    expect(books).toHaveLength(50);
    expect(books[0]).toMatchObject({
      goodreadsId: '42844155',
      title: "Harry Potter and the Philosopher's Stone (Harry Potter, #1)",
      authors: ['J.K. Rowling'],
      avgRating: 4.47,
      ratingsCount: 11949548,
      publishedYear: 1997,
    });
    expect(books.every((book) => book.avgRating !== null && book.ratingsCount !== null && book.coverUrl)).toBe(true);
  });
});

describe('popular by publication date', () => {
  it('reads the month page from its embedded data, blurb as plain text', () => {
    const books = parsePopularByDate(fixture('popular-by-date-2026-12.html'), 2026);
    expect(books).toHaveLength(15);
    expect(books[0]).toMatchObject({
      goodreadsId: '237922419',
      title: 'Vine of Hearts (The Evermore Trilogy, #2)',
      authors: ['Julie Soto'],
      avgRating: 4.71,
      ratingsCount: 8838,
      publishedYear: 2026,
      rank: 1,
      votes: 63867,
    });
    expect(books[0].description).toMatch(/^Return to a world sparkling/);
    expect(books[0].description).not.toMatch(/<\/?b>|<br/);
  });

  it('reads the year page, which ranks works and points at their best edition', () => {
    const books = parsePopularByDate(fixture('popular-by-date-2026.html'), 2026);
    expect(books).toHaveLength(15);
    expect(books[0]).toMatchObject({ goodreadsId: '238226982', title: 'Yesteryear', authors: ['Caro Claire Burke'], avgRating: 3.81, rank: 1 });
    expect(books.every((book) => book.authors.length === 1 && book.ratingsCount !== null)).toBe(true);
  });

  it('gives nothing for a page without embedded data', () => {
    expect(parsePopularByDate('<html><body>nothing</body></html>', 2026)).toEqual([]);
    expect(parsePopularByDate('<script id="__NEXT_DATA__" type="application/json">{oops</script>', 2026)).toEqual([]);
  });
});
