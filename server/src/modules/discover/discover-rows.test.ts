import { describe, expect, it } from 'vitest';

import { orderTabs, scoreTabs, tabsOfGenre } from './discover-genres';
import { foldOwnership, readSnapshot } from './discover-ownership';
import { awardsRow, bareTitle, inLanguage, otherAppearances, pickFeatured, toDiscoverItem, trendingRow } from './discover-rows';
import { discoverEntry } from './discover.fixtures';

const NONE = { bookIds: [], possiblyOwnedBookId: null, possiblyOwnedTitle: null, requests: {} };

describe('Discover genre tabs', () => {
  it.each([
    ['Crime/Thriller/Polar', ['mystery-thriller']],
    ['Fiction', ['literary-fiction']],
    ['French Literature', ['literary-fiction']],
    ['Science Fiction Fantasy', ['fantasy', 'science-fiction']],
    ['Historical Mystery', ['mystery-thriller', 'historical-fiction']],
    ['Non Fiction', ['nonfiction']],
    ['Self-Help', ['nonfiction']],
    ['Young Adult Fantasy', ['fantasy', 'young-adult']],
    ['Audiobook', []],
    ['Adult', []],
  ])('folds %s into %j', (name, tabs) => {
    expect(tabsOfGenre(name)).toEqual(tabs);
  });

  it('counts each book once per tab and orders tabs by score after "all"', () => {
    const scores = scoreTabs([
      { bookId: 1, genre: 'Fantasy' },
      { bookId: 1, genre: 'High Fantasy' },
      { bookId: 2, genre: 'Fantasy' },
      { bookId: 3, genre: 'Thriller' },
    ]);
    expect(scores.get('fantasy')).toBe(2);
    const tabs = orderTabs(scores);
    expect(tabs.slice(0, 4).map((tab) => tab.key)).toEqual(['all', 'fantasy', 'mystery-thriller', 'science-fiction']);
    expect(tabs[1]).toEqual({ key: 'fantasy', labelKey: 'discover.tabs.fantasy', score: 2 });
    expect(tabs).toHaveLength(10);
  });
});

describe('Discover rows', () => {
  it('interleaves trending places across tabs and shows each book once', () => {
    const entries = [
      discoverEntry({ id: 1 }, { tab: 'horror', rank: 1, feedKey: 'gr:most_read:horror' }),
      discoverEntry({ id: 2 }, { tab: 'fantasy', rank: 2 }),
      discoverEntry({ id: 3 }, { tab: 'fantasy', rank: 1 }),
      discoverEntry({ id: 1 }, { tab: 'fantasy', rank: 3 }),
    ];
    expect(trendingRow(entries, 20).map((entry) => entry.item.id)).toEqual([3, 1, 2]);
    expect(trendingRow(entries, 2)).toHaveLength(2);
  });

  it('puts winners before nominees, each newest first', () => {
    const award = (id: number, year: number, role: 'winner' | 'nominee', rank = 1) =>
      discoverEntry(
        { id },
        { shelf: 'award', feedKey: `gr:choice:${year}:fantasy`, rank, awardName: 'Goodreads Choice: Fantasy', awardYear: year, awardRole: role },
      );
    const row = awardsRow([award(1, 2025, 'winner'), award(2, 2026, 'nominee', 2), award(3, 2026, 'winner'), award(4, 2026, 'nominee', 3)], 20);
    expect(row.map((entry) => entry.item.id)).toEqual([3, 1, 2, 4]);
  });

  it('filters by the item language', () => {
    const entries = [discoverEntry({ id: 1, language: 'fr' }), discoverEntry({ id: 2, language: 'en' })];
    expect(inLanguage(entries, 'fr').map((entry) => entry.item.id)).toEqual([1]);
    expect(inLanguage(entries, 'all')).toHaveLength(2);
  });

  it('lists the other places a book shows up, awards first', () => {
    const shown = discoverEntry({ id: 5 }, { tab: 'fantasy', rank: 4 });
    const all = [
      shown,
      discoverEntry({ id: 5 }, { tab: 'young-adult', rank: 9, feedKey: 'gr:most_read:young-adult' }),
      discoverEntry(
        { id: 5 },
        { shelf: 'award', tab: 'fantasy', feedKey: 'gr:award:hugo', awardName: 'Hugo Award', awardYear: 2026, awardRole: 'winner' },
      ),
      discoverEntry(
        { id: 5 },
        { shelf: 'award', tab: 'science-fiction', feedKey: 'gr:award:hugo', awardName: 'Hugo Award', awardYear: 2026, awardRole: 'winner' },
      ),
      discoverEntry({ id: 6 }, { tab: 'fantasy', rank: 1 }),
    ];
    expect(otherAppearances(shown, all)).toEqual([
      { shelf: 'award', tab: 'fantasy', rank: 1, award: { key: 'hugo', name: 'Hugo Award', year: 2026, role: 'winner' } },
      { shelf: 'trending', tab: 'young-adult', rank: 9, award: null },
    ]);
  });

  it('shapes an item as a Goodreads shelf row and hides the possible copy once one is certain', () => {
    const entry = discoverEntry({ id: 1, goodreadsId: '42', title: 'Book (Series, #2)' }, { rank: 3 });
    const item = toDiscoverItem(entry, [], {
      bookIds: [7],
      possiblyOwnedBookId: 8,
      possiblyOwnedTitle: 'Book',
      requests: { ebook: { id: 2, status: 'pending' } },
    });
    expect(item).toMatchObject({
      key: '42',
      goodreadsId: '42',
      source: 'discover',
      bookIds: [7],
      trendingRank: 3,
      award: null,
      possiblyOwnedBookId: null,
    });
    expect(item.request).toEqual({ id: 2, status: 'pending' });
    expect(bareTitle(item.title)).toBe('Book');
  });

  it('features the top trending book not held, else the newest award winner not held', () => {
    const held = toDiscoverItem(discoverEntry({ id: 1, goodreadsId: '1' }), [], { ...NONE, bookIds: [3] });
    const maybe = toDiscoverItem(discoverEntry({ id: 2, goodreadsId: '2' }), [], { ...NONE, possiblyOwnedBookId: 4 });
    const free = toDiscoverItem(discoverEntry({ id: 3, goodreadsId: '3' }, { rank: 3 }), [], NONE);
    const winner = toDiscoverItem(
      discoverEntry(
        { id: 4, goodreadsId: '4' },
        { shelf: 'award', awardName: 'Booker Prize', awardYear: 2026, awardRole: 'winner', feedKey: 'gr:award:booker' },
      ),
      [],
      NONE,
    );
    expect(pickFeatured([held, maybe, free], [winner])?.goodreadsId).toBe('3');
    expect(pickFeatured([held, maybe], [winner])?.goodreadsId).toBe('4');
    expect(pickFeatured([held], [])).toBeNull();
  });
});

describe('Discover ownership', () => {
  it('reads library copies per Goodreads id and the copies on her own read shelf', () => {
    const snapshot = readSnapshot({
      items: [
        { goodreadsId: '1', bookIds: [10], shelves: ['read'] },
        { goodreadsId: '2', bookIds: [11], shelves: ['read'], source: 'list-9' },
        { goodreadsId: '3', bookIds: [], shelves: ['read'] },
      ],
    });
    expect(snapshot.bookIdsByGoodreadsId).toEqual(
      new Map([
        ['1', [10]],
        ['2', [11]],
      ]),
    );
    expect(snapshot.readBookIds).toEqual([10]);
    expect(readSnapshot(null).readBookIds).toEqual([]);
  });

  it('folds both media answers with the synced copies and her own requests', () => {
    const owned = foldOwnership(
      [
        { goodreadsId: '1', mediaKind: 'ebook' },
        { goodreadsId: '1', mediaKind: 'audiobook' },
      ],
      [
        {
          ownedBookId: null,
          possiblyOwnedBookId: 9,
          possiblyOwnedTitle: 'Dune',
          existingRequestId: null,
          existingRequestStatus: null,
          alreadySubscribed: false,
        },
        { ownedBookId: 12, existingRequestId: 4, existingRequestStatus: 'pending', alreadySubscribed: true },
      ],
      new Map([['1', [10]]]),
      new Map([['1', { ebook: { id: 2, status: 'approved', selfServe: true } }]]),
    );
    expect(owned.get('1')).toEqual({
      bookIds: [10, 12],
      possiblyOwnedBookId: 9,
      possiblyOwnedTitle: 'Dune',
      requests: { ebook: { id: 2, status: 'approved', selfServe: true }, audiobook: { id: 4, status: 'pending' } },
    });
  });
});
