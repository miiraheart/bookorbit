import { readFileSync } from 'fs';
import { join } from 'path';

import { describe, expect, it } from 'vitest';

import { DiscoverChallengeError, type DiscoverFetcher } from './discover-fetcher';
import { matchKey, sameBook, TitleMatcher, unmatchedBook, type StoredMatch } from './discover-title-matcher';
import type { WikiWinner } from './parsers/wikipedia-prize.parser';

const NOW = Date.parse('2026-12-11T03:30:00Z');
const DAY = 24 * 60 * 60 * 1000;
const festin: WikiWinner = { year: 2026, title: 'Festin de larmes', author: 'Morgane Caussarieu et Vincent Tassy', tabs: ['fantasy'], label: null };
const other: WikiWinner = { year: 2025, title: 'Un printemps de sang', author: 'Fabien Cerutti', tabs: ['fantasy'], label: null };
const answer = readFileSync(join(__dirname, 'test-fixtures', 'autocomplete-festin.json'), 'utf8');

function setup(known: Record<string, StoredMatch> = {}, body: string | null = answer, budget = 25) {
  const paths: string[] = [];
  const saved: [string, string | null][] = [];
  const fetcher = {
    page: (path: string) => {
      paths.push(path);
      return Promise.resolve(body);
    },
  } as unknown as DiscoverFetcher;
  const store = {
    matches: (keys: readonly string[]) => Promise.resolve(new Map(keys.filter((key) => known[key]).map((key) => [key, known[key]]))),
    saveMatch: (key: string, goodreadsId: string | null) => {
      saved.push([key, goodreadsId]);
      return Promise.resolve();
    },
  };
  return { matcher: new TitleMatcher(fetcher, store, () => NOW, budget), paths, saved };
}

describe('TitleMatcher', () => {
  it('matches a winner through one autocomplete lookup, title and one author name agreeing, and keeps the answer', async () => {
    const { matcher, paths, saved } = setup();
    const [book] = await matcher.resolve([festin]);
    expect(book).toMatchObject({ goodreadsId: '223329896', source: 'goodreads', title: 'Festin de larmes', avgRating: 4.11 });
    expect(paths).toEqual(['/book/auto_complete?format=json&q=Festin%20de%20larmes%20Morgane%20Caussarieu%20et%20Vincent%20Tassy']);
    expect(saved).toEqual([[matchKey(festin), '223329896']]);
  });

  it('keeps a miss and shows the winner by title and author, under a short stable id', async () => {
    const { matcher, saved } = setup();
    const [book] = await matcher.resolve([other]);
    expect(book).toMatchObject({ source: 'title', title: 'Un printemps de sang', authors: ['Fabien Cerutti'], coverUrl: null });
    expect(book.goodreadsId).toMatch(/^t:[0-9a-f]{32}$/);
    expect(book.goodreadsId).toBe(unmatchedBook(other).goodreadsId);
    expect(saved).toEqual([[matchKey(other), null]]);
  });

  it('asks nothing for a known match or a recent miss, and asks again once the miss is a month old', async () => {
    const known = {
      [matchKey(festin)]: { goodreadsId: '223329896', checkedAt: new Date(NOW - 400 * DAY) },
      [matchKey(other)]: { goodreadsId: null, checkedAt: new Date(NOW - 10 * DAY) },
    };
    const first = setup(known);
    const books = await first.matcher.resolve([festin, other]);
    expect(first.paths).toEqual([]);
    expect(books.map((book) => book.source)).toEqual(['goodreads', 'title']);
    const later = setup({ [matchKey(other)]: { goodreadsId: null, checkedAt: new Date(NOW - 31 * DAY) } });
    await later.matcher.resolve([other]);
    expect(later.paths).toHaveLength(1);
  });

  it('stops looking up once the run budget is spent, leaving the rest unmatched and unsaved', async () => {
    const { matcher, paths, saved } = setup({}, answer, 1);
    const books = await matcher.resolve([festin, other]);
    expect(paths).toHaveLength(1);
    expect(books[1].source).toBe('title');
    expect(saved).toHaveLength(1);
  });

  it('keeps the books unmatched and says Goodreads refused when the answer is a challenge page', async () => {
    const { matcher } = setup({}, '<html><div id="challenge-container"></div></html>');
    const [book] = await matcher.resolve([festin]);
    expect(book.source).toBe('title');
    expect(matcher.stoppedBy).toBeInstanceOf(DiscoverChallengeError);
  });

  it('wants the title and an author name to agree', () => {
    const hit = {
      goodreadsId: '1',
      title: 'Festin de larmes',
      bareTitle: 'Festin de larmes',
      authors: ['Vincent Tassy'],
      coverUrl: null,
      description: null,
      avgRating: null,
      ratingsCount: null,
      publishedYear: null,
    };
    expect(sameBook(festin, hit)).toBe(true);
    expect(sameBook(festin, { ...hit, authors: ['Someone Else'] })).toBe(false);
    expect(sameBook(festin, { ...hit, bareTitle: 'Festin' })).toBe(false);
    expect(
      sameBook({ title: 'Les Dieux lents', author: 'Claire North' }, { ...hit, bareTitle: 'Les Dieux lents : roman', authors: ['Claire North'] }),
    ).toBe(true);
  });
});
