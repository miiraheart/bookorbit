import { describe, expect, it } from 'vitest';

import { discoverEntry } from './discover.fixtures';
import { appearanceOf, bareTitle, otherAppearances, toDiscoverItem } from './discover-rows';

const lists = new Map([['50', 'The Best Epic Fantasy']]);

describe('Discover rows', () => {
  it('strips the series Goodreads appends, but never empties a title', () => {
    expect(bareTitle('Sunrise on the Reaping (The Hunger Games, #0)')).toBe('Sunrise on the Reaping');
    expect(bareTitle('(Untitled)')).toBe('(Untitled)');
  });

  it('says which chart, list or prize a place is', () => {
    expect(appearanceOf(discoverEntry({}, { feedKey: 'gr:chart:fr:month', shelf: 'chart', tab: 'all', rank: 3 }), lists)).toEqual({
      shelf: 'chart',
      tab: 'all',
      rank: 3,
      award: null,
      chart: { country: 'fr', period: 'month' },
      list: null,
      dated: null,
    });
    expect(appearanceOf(discoverEntry({}, { feedKey: 'gr:dated:year', shelf: 'dated', tab: 'all' }), lists).dated).toBe('year');
    expect(appearanceOf(discoverEntry({}, { feedKey: 'gr:list:50', shelf: 'list', tab: 'all', rank: 7 }), lists).list).toEqual({
      id: '50',
      title: 'The Best Epic Fantasy',
    });
    const award = discoverEntry({}, { feedKey: 'gr:award:booker', shelf: 'award', awardName: 'Booker Prize', awardYear: 2025, awardRole: 'winner' });
    expect(appearanceOf(award, lists).award).toEqual({ key: 'booker', name: 'Booker Prize', year: 2025, role: 'winner' });
  });

  it('lists every other place once per feed: prizes newest first, then charts, weekly lists and public lists', () => {
    const all = [
      discoverEntry({ id: 1 }, { feedKey: 'gr:list:50', shelf: 'list', tab: 'all', rank: 4 }),
      discoverEntry({ id: 1 }, { feedKey: 'gr:most_read:fantasy', shelf: 'trending', rank: 2 }),
      discoverEntry({ id: 1 }, { feedKey: 'gr:chart:all:week', shelf: 'chart', tab: 'all', rank: 9 }),
      discoverEntry({ id: 1 }, { feedKey: 'gr:award:hugo', shelf: 'award', tab: 'fantasy', awardName: 'Hugo Award', awardYear: 2024 }),
      discoverEntry({ id: 1 }, { feedKey: 'gr:award:hugo', shelf: 'award', tab: 'science-fiction', awardName: 'Hugo Award', awardYear: 2024 }),
      discoverEntry({ id: 1 }, { feedKey: 'gr:award:nebula', shelf: 'award', awardName: 'Nebula Award', awardYear: 2025 }),
      discoverEntry({ id: 2 }, { feedKey: 'gr:award:booker', shelf: 'award', awardName: 'Booker Prize', awardYear: 2026 }),
    ];
    const others = otherAppearances(1, 'gr:most_read:fantasy', all, lists);
    expect(others.map((place) => place.award?.name ?? place.chart?.period ?? place.list?.title)).toEqual([
      'Nebula Award',
      'Hugo Award',
      'week',
      'The Best Epic Fantasy',
    ]);
  });

  it('shapes a book as a Goodreads shelf row with its place, arrow and languages, and what the library holds of it', () => {
    const entry = discoverEntry({ id: 3, languages: ['en', 'fr'], genreTabs: ['fantasy'], language: 'fr' }, { votes: 120 });
    const holdings = { formats: ['EPUB', 'PDF'], ebook: true, audiobook: false };
    const owned = { bookIds: [7], holdings, checking: true, requests: {} };
    const item = toDiscoverItem({ item: entry.item, entry, rank: 2, movement: 'up' }, [], owned, 4, lists);
    expect(item).toMatchObject({
      key: '1003',
      goodreadsId: '1003',
      source: 'discover',
      bookIds: [7],
      language: 'fr',
      languages: ['en', 'fr'],
      genreTabs: ['fantasy'],
      trendingRank: 4,
      rank: 2,
      movement: 'up',
      votes: 120,
      holdings,
    });
    const none = toDiscoverItem({ item: entry.item, entry: null, rank: null, movement: null }, [], { ...owned, bookIds: [] }, null, lists);
    expect(none).toMatchObject({ bookIds: [], holdings: null, checking: true, votes: null, award: null });
    expect(item.checking).toBe(false);
  });

  it('gives a book a store listed by ISBN, with no Goodreads book, its ISBN and no provider, so it is asked for by ISBN, title and author', () => {
    const entry = discoverEntry({ goodreadsId: 't:abc', source: 'title', frIsbn13: '9782017349563', languages: ['fr'], language: 'fr' });
    const owned = { bookIds: [], holdings: null, checking: false, requests: {} };
    for (const french of [false, true]) {
      const item = toDiscoverItem({ item: entry.item, entry, rank: 1, movement: null }, [], owned, null, lists, french);
      expect(item).toMatchObject({ key: 't:abc', goodreadsId: null, matched: false, isbn13: '9782017349563', providerKey: null });
    }
    const winner = discoverEntry({ goodreadsId: 't:def', source: 'title' });
    const titleOnly = toDiscoverItem({ item: winner.item, entry: winner, rank: 1, movement: null }, [], owned, null, lists);
    expect(titleOnly).toMatchObject({ isbn13: null, providerKey: null });
    const goodreads = discoverEntry();
    expect(toDiscoverItem({ item: goodreads.item, entry: goodreads, rank: 1, movement: null }, [], owned, null, lists)).not.toHaveProperty(
      'providerKey',
    );
  });
});
