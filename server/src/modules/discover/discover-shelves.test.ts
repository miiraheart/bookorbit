import { describe, expect, it } from 'vitest';
import type { DiscoverShelfKey } from '@bookorbit/types';

import { discoverEntry, discoverItem } from './discover.fixtures';
import { historyNeeds } from './discover-chart-shelves';
import { EMPTY_HISTORY, historyKey, shiftDate } from './discover-rankings';
import type { ShelfInput } from './discover-shelf-input';
import { buildShelves } from './discover-shelves';
import { buildTaste } from './discover-taste';
import type { StoredDiscoverEntry, StoredDiscoverItem } from './discover.repository';

const TODAY = '2026-12-10';
type ItemPart = Partial<StoredDiscoverItem>;

function entries(feedKey: string, shelf: StoredDiscoverEntry['shelf'], tab: string, items: ItemPart[], extra: Partial<StoredDiscoverEntry> = {}) {
  return items.map((item, index) => discoverEntry(item, { feedKey, shelf, tab, rank: index + 1, ...extra }));
}

function book(id: number, extra: ItemPart = {}): ItemPart {
  return { id, title: `Book ${id}`, genreTabs: ['fantasy'], languages: ['en'], avgRating: 4, ratingsCount: 500, ...extra };
}

function input(list: StoredDiscoverEntry[], extra: Partial<ShelfInput> = {}): ShelfInput {
  const items = new Map(list.map((entry) => [entry.item.id, entry.item]));
  return {
    tab: 'fantasy',
    lang: 'all',
    today: TODAY,
    topTabs: ['fantasy'],
    entries: list,
    items,
    history: EMPTY_HISTORY,
    lists: [],
    taste: buildTaste([], [], new Map()),
    ...extra,
  };
}

function shelf(shelves: ReturnType<typeof buildShelves>, key: DiscoverShelfKey) {
  return shelves.find((candidate) => candidate.key === key);
}

const ids = (picks: { item: { id: number } }[] | undefined) => picks?.map((p) => p.item.id);

describe('Discover shelves', () => {
  it('seeds a genre month from the site-wide month chart filtered to the genre, topped up from its popular shelf, and says so', () => {
    const list = [
      ...entries('gr:chart:all:month', 'chart', 'all', [book(1), book(2, { genreTabs: ['romance'] }), book(3)]),
      ...entries('gr:popular:fantasy', 'popular', 'fantasy', [book(3), book(4), book(5)]),
    ];
    const month = shelf(buildShelves(input(list)), 'top-month')!;
    expect(ids(month.picks)).toEqual([1, 3, 4, 5]);
    expect(month.basis).toEqual({ key: 'globalFilteredShelf', params: { period: 'month' } });
    expect(month.picks.map((p) => p.movement)).toEqual([null, null, null, null]);
    expect(month.notice).toBeNull();
  });

  it("uses the genre's own nightly charts once seven nights are kept", () => {
    const monthNow = historyNeeds('fantasy', TODAY).filter((need) => need.kind === 'standing' && !need.feedKeys[0].startsWith('ap:'))[0];
    const history = {
      previous: new Map(),
      standings: new Map([[historyKey(monthNow), { ids: [9, 1, 7, 8], nights: 7, firstNight: shiftDate(TODAY, -6) }]]),
    };
    const list = [...entries('gr:most_read:fantasy', 'trending', 'fantasy', [book(1)]), ...entries('gr:chart:all:month', 'chart', 'all', [book(1)])];
    const items = new Map([
      ...list.map((entry) => [entry.item.id, entry.item] as const),
      ...[9, 7, 8].map((id) => [id, discoverItem(book(id))] as const),
    ]);
    const month = shelf(buildShelves(input(list, { history, items })), 'top-month')!;
    expect(ids(month.picks)).toEqual([9, 1, 7, 8]);
    expect(month.basis).toEqual({ key: 'nightly', params: { nights: 7, since: shiftDate(TODAY, -6) } });
  });

  it('reads the All tab top 10s from the site charts, and from the France charts in French, leaving out the France widget there', () => {
    const list = [
      ...entries('gr:chart:all:week', 'chart', 'all', [book(1), book(2)]),
      ...entries('gr:chart:fr:week', 'chart', 'all', [
        book(3, { languages: ['fr'], language: 'fr' }),
        book(4, { languages: ['en', 'fr'], frTitle: 'Le livre 4' }),
        book(6, { languages: ['en', 'fr'] }),
      ]),
      ...entries('gr:award:goncourt', 'award', 'literary-fiction', [book(5, { languages: ['fr'], language: 'fr' })], {
        awardName: 'Prix Goncourt',
        awardYear: 2026,
        awardRole: 'winner',
      }),
    ];
    const all = buildShelves(input(list, { tab: 'all' }));
    expect(ids(shelf(all, 'top-week')!.picks)).toEqual([1, 2]);
    expect(shelf(all, 'france')!.columns.map((column) => [column.period, ids(column.picks)])).toEqual([
      ['week', [3, 4, 6]],
      ['month', []],
      ['year', []],
    ]);
    const french = buildShelves(input(list, { tab: 'all', lang: 'fr' }));
    expect(ids(shelf(french, 'top-week')!.picks)).toEqual([3, 4]);
    expect(shelf(french, 'france')).toBeUndefined();
    expect(shelf(french, 'france-prizes')).toBeUndefined();
    expect(ids(shelf(french, 'award-winners')!.picks)).toEqual([5]);
  });

  it('keeps a book that is in both languages under both filters', () => {
    const list = entries('gr:new:fantasy', 'new', 'fantasy', [
      book(1, { languages: ['en', 'fr'], frTitle: 'Livre 1' }),
      book(2),
      book(3, { languages: ['fr'], language: 'fr' }),
    ]);
    expect(ids(shelf(buildShelves(input(list, { lang: 'en' })), 'new-releases')!.picks)).toEqual([1, 2]);
    expect(ids(shelf(buildShelves(input(list, { lang: 'fr' })), 'new-releases')!.picks)).toEqual([1, 3]);
  });

  it('calls chart books worth the hype only when rated 4.2 or more by 10,000 readers or more', () => {
    const list = entries('gr:most_read:fantasy', 'trending', 'fantasy', [
      book(1, { avgRating: 4.3, ratingsCount: 20_000 }),
      book(2, { avgRating: 4.1, ratingsCount: 90_000 }),
      book(3, { avgRating: 4.5, ratingsCount: 9_000 }),
    ]);
    expect(ids(shelf(buildShelves(input(list)), 'worth-the-hype')!.picks)).toEqual([1]);
  });

  it('finds hidden gems on the popular shelf: well rated, a middling crowd, on no chart', () => {
    const list = [
      ...entries('gr:popular:fantasy', 'popular', 'fantasy', [
        book(1, { avgRating: 4.3, ratingsCount: 5_000 }),
        book(2, { avgRating: 4.4, ratingsCount: 500_000 }),
        book(3, { avgRating: 4.6, ratingsCount: 3_000 }),
        book(4, { avgRating: 4.5, ratingsCount: 4_000 }),
      ]),
      ...entries('gr:most_read:fantasy', 'trending', 'fantasy', [book(4, { avgRating: 4.5, ratingsCount: 4_000 })]),
    ];
    expect(ids(shelf(buildShelves(input(list)), 'hidden-gems')!.picks)).toEqual([3, 1]);
  });

  it('puts award winners and nominees apart, newest first, with a chip per prize', () => {
    const award = (role: 'winner' | 'nominee', year: number) => ({ awardName: 'Hugo Award', awardYear: year, awardRole: role });
    const list = [
      ...entries('gr:award:hugo', 'award', 'fantasy', [book(1)], award('winner', 2024)),
      ...entries('gr:choice:2026:fantasy', 'award', 'fantasy', [book(2)], { ...award('winner', 2026), awardName: 'Goodreads Choice: Fantasy' }),
      ...entries('gr:choice:2026:fantasy', 'award', 'fantasy', [book(3)], { ...award('nominee', 2026), rank: 2 }),
    ];
    const shelves = buildShelves(input(list));
    expect(ids(shelf(shelves, 'award-winners')!.picks)).toEqual([2, 1]);
    expect(shelf(shelves, 'award-winners')!.prizes.map((prize) => prize.key)).toEqual(['choice:fantasy', 'hugo']);
    expect(ids(shelf(shelves, 'award-nominees')!.picks)).toEqual([3]);
  });

  it('shapes each shelf for its widget', () => {
    const shapes = Object.fromEntries(buildShelves(input([], { tab: 'all' })).map((draft) => [draft.key, draft.shape]));
    expect(shapes).toMatchObject({
      'top-week': 'ranking',
      'award-winners': 'spotlight',
      'public-lists': 'lists',
      france: 'compact',
      'new-releases': 'row',
    });
  });

  it('builds the personal shelves from her reading: rated authors first, read books left out, the next volume of a started series', () => {
    const snapshot = {
      items: [
        {
          goodreadsId: '1001',
          title: 'Fourth Wing (The Empyrean, #1)',
          authors: ['Rebecca Yarros'],
          rating: 5,
          shelves: ['read'],
          readAt: '2026-11-01',
        },
        { goodreadsId: '1099', title: 'Other', authors: ['Casual Writer'], rating: 2, shelves: ['read'], readAt: '2026-10-01' },
      ],
    };
    const taste = buildTaste(snapshot.items, [], new Map([['fantasy', 3]]));
    const list = entries('gr:most_read:fantasy', 'trending', 'fantasy', [
      book(1, { title: 'Fourth Wing (The Empyrean, #1)', authors: ['Rebecca Yarros'] }),
      book(2, { title: 'Iron Flame (The Empyrean, #2)', authors: ['Rebecca Yarros'] }),
      book(3, { title: 'Casual Book', authors: ['Casual Writer'] }),
      book(4, { title: 'Unrelated', authors: ['Someone'], genreTabs: [] }),
    ]);
    const shelves = buildShelves(input(list, { taste }));
    expect(ids(shelf(shelves, 'for-you')!.picks)).toEqual([2, 3]);
    expect(ids(shelf(shelves, 'next-in-series')!.picks)).toEqual([2]);
    const because = shelves.filter((draft) => draft.key === 'because-you-read');
    expect(because.map((draft) => [draft.id, draft.titleParams, draft.basis?.key, ids(draft.picks)])).toEqual([
      ['because-you-read:genre:fantasy', { title: 'Fourth Wing', genreTab: 'fantasy' }, 'becauseGenre', [3]],
    ]);
  });

  it('calls a row "Because you read" only when four books or more are really linked to that book', () => {
    const snapshot = {
      items: [
        {
          goodreadsId: '1001',
          title: 'Fourth Wing (The Empyrean, #1)',
          authors: ['Rebecca Yarros'],
          rating: 5,
          shelves: ['read'],
          readAt: '2026-11-01',
        },
      ],
    };
    const taste = buildTaste(snapshot.items, [], new Map([['fantasy', 3]]));
    const yarros = (id: number, title: string) => book(id, { title, authors: ['Rebecca Yarros'] });
    const list = entries('gr:most_read:fantasy', 'trending', 'fantasy', [
      yarros(1, 'Fourth Wing (The Empyrean, #1)'),
      yarros(2, 'Iron Flame (The Empyrean, #2)'),
      yarros(3, 'Onyx Storm (The Empyrean, #3)'),
      yarros(4, 'The Things We Leave Unfinished'),
      yarros(5, 'Great and Precious Things'),
      book(6, { title: 'Other Fantasy', authors: ['Someone'] }),
    ]);
    const because = buildShelves(input(list, { taste })).filter((draft) => draft.key === 'because-you-read');
    expect(because.map((draft) => [draft.id, draft.titleParams.title, draft.basis?.key, ids(draft.picks)])).toEqual([
      ['because-you-read:1001', 'Fourth Wing', 'because', [2, 3, 4, 5]],
    ]);
  });
});
