import { describe, expect, it } from 'vitest';

import { discoverEntry } from './discover.fixtures';
import { buildTaste, nextInSeries } from './discover-taste';

const item = (id: number, title: string) =>
  discoverEntry({ id, goodreadsId: `g${id}`, title, authors: ['Robert Jordan'] }, { feedKey: 'x', shelf: 'chart', tab: 'all', rank: id }).item;

const snapshot = {
  items: [{ source: 'me', shelves: ['read'], title: 'The Eye of the World (The Wheel of Time, #1)', goodreadsId: 'g1', authors: ['Robert Jordan'] }],
};

describe('Discover next in series', () => {
  const pool = [
    item(0, 'New Spring (The Wheel of Time, #0)'),
    item(2, 'The Great Hunt (The Wheel of Time, #2)'),
    item(3, 'The Dragon Reborn (The Wheel of Time, #3)'),
  ];

  it('follows the series catalogue when it knows the series', () => {
    const taste = buildTaste(snapshot, [], new Map(), [
      { seriesName: 'The Wheel of Time', seriesId: 7, position: 3, title: 'The Dragon Reborn', isbn13: null },
    ]);
    expect(nextInSeries(taste, pool).map((entry) => entry.title)).toEqual(['The Dragon Reborn (The Wheel of Time, #3)']);
  });

  it('matches the catalogue next volume by title when Goodreads numbers it differently', () => {
    const taste = buildTaste(snapshot, [], new Map(), [
      { seriesName: 'The Wheel of Time', seriesId: 7, position: 2.5, title: 'The Great Hunt', isbn13: null },
    ]);
    expect(nextInSeries(taste, pool).map((entry) => entry.title)).toEqual(['The Great Hunt (The Wheel of Time, #2)']);
  });

  it('keeps the title numbers for a series the catalogue does not know', () => {
    const taste = buildTaste(snapshot, [], new Map());
    expect(nextInSeries(taste, pool).map((entry) => entry.title)).toEqual(['The Great Hunt (The Wheel of Time, #2)']);
  });
});
