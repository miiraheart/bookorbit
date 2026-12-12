import { describe, expect, it } from 'vitest';
import type { DiscoverShelfKey } from '@bookorbit/types';

import { discoverEntry } from './discover.fixtures';
import { storedList } from './discover-refresh.test-helpers';
import { historyNeeds } from './discover-chart-shelves';
import { EMPTY_HISTORY, historyKey } from './discover-rankings';
import { toDiscoverItem } from './discover-rows';
import type { ShelfInput } from './discover-shelf-input';
import { buildShelves } from './discover-shelves';
import { buildTaste } from './discover-taste';
import type { StoredDiscoverEntry, StoredDiscoverItem } from './discover.repository';

type ItemPart = Partial<StoredDiscoverItem>;

function entries(feedKey: string, shelf: StoredDiscoverEntry['shelf'], tab: string, items: ItemPart[], extra: Partial<StoredDiscoverEntry> = {}) {
  return items.map((item, index) => discoverEntry(item, { feedKey, shelf, tab, rank: index + 1, ...extra }));
}

const fr = (id: number, extra: ItemPart = {}): ItemPart => ({
  id,
  title: `Livre ${id}`,
  genreTabs: ['fantasy'],
  languages: ['fr'],
  language: 'fr',
  ...extra,
});
const en = (id: number, extra: ItemPart = {}): ItemPart => ({ id, title: `Book ${id}`, genreTabs: ['fantasy'], languages: ['en'], ...extra });
const TODAY = '2026-12-11';
const won = (name: string, year: number) => ({ awardName: name, awardYear: year, awardRole: 'winner' as const });

function input(list: StoredDiscoverEntry[], extra: Partial<ShelfInput> = {}): ShelfInput {
  return {
    tab: 'fantasy',
    lang: 'fr',
    today: TODAY,
    topTabs: ['fantasy'],
    entries: list,
    items: new Map(list.map((entry) => [entry.item.id, entry.item])),
    history: EMPTY_HISTORY,
    lists: [],
    taste: buildTaste(null, [], new Map()),
    ...extra,
  };
}

const shelf = (shelves: ReturnType<typeof buildShelves>, key: DiscoverShelfKey) => shelves.find((candidate) => candidate.key === key)!;
const ids = (picks: { item: { id: number } }[]) => picks.map((p) => p.item.id);

describe('Discover shelves in French', () => {
  it("ranks a genre's French top 10s from Apple Books France, month and year saying in how many nights they start, not repeating the week", () => {
    const list = entries('ap:chart:fr:fantasy', 'chart', 'fantasy', [fr(1), fr(3), fr(4), fr(5)]);
    const shelves = buildShelves(input(list));
    const week = shelf(shelves, 'top-week');
    expect(ids(week.picks)).toEqual([1, 3, 4, 5]);
    expect(week.picks.map((p) => p.rank)).toEqual([1, 2, 3, 4]);
    expect(week.basis).toEqual({ key: 'appleChart', params: { period: 'week' } });
    expect(week.notice).toBeNull();
    expect(shelf(shelves, 'top-month')).toMatchObject({ picks: [], notice: { key: 'rankingStarts', params: { period: 'month', nights: 7 } } });
    expect(shelf(shelves, 'top-year')).toMatchObject({ picks: [], notice: { key: 'rankingStarts', params: { period: 'year', nights: 30 } } });
    const monthNow = historyNeeds('fantasy', TODAY).filter((need) => need.kind === 'standing' && need.feedKeys[0] === 'ap:chart:fr:fantasy')[0];
    const history = { previous: new Map(), standings: new Map([[historyKey(monthNow), { ids: [5, 4, 3, 1], nights: 9, firstNight: '2026-12-03' }]]) };
    const month = shelf(buildShelves(input(list, { history })), 'top-month');
    expect(ids(month.picks)).toEqual([5, 4, 3, 1]);
    expect(month.basis).toEqual({ key: 'appleNightly', params: { nights: 9, since: '2026-12-03', period: 'month' } });
  });

  it("falls back from a genre's empty Apple chart to the whole French store's, saying so", () => {
    const list = entries('ap:chart:fr:all', 'chart', 'all', [fr(1), fr(2, { genreTabs: ['romance'] }), fr(3), fr(4)]);
    const week = shelf(buildShelves(input(list, { tab: 'horror' })), 'top-week');
    expect(week.notice).toEqual({ key: 'noGenreChart', params: { lang: 'fr', genre: 'horror', period: 'week' } });
    expect(ids(week.picks)).toEqual([1, 2, 3, 4]);
    expect(week.basis).toEqual({ key: 'appleChart', params: { period: 'week' } });
  });

  it("shows a genre's French prize winners among its award winners, and keeps English prizes out of French", () => {
    const list = [
      ...entries('gr:award:grand-prix-imaginaire', 'award', 'fantasy', [fr(1), fr(2), fr(3), fr(4)], won("Grand Prix de l'Imaginaire", 2024)),
      ...entries('gr:award:hugo', 'award', 'fantasy', [en(5)], won('Hugo Award', 2025)),
    ];
    const winners = shelf(buildShelves(input(list)), 'award-winners');
    expect(ids(winners.picks)).toEqual([1, 2, 3, 4]);
    expect(winners.notice).toBeNull();
    expect(winners.prizes.map((prize) => prize.key)).toEqual(['grand-prix-imaginaire']);
  });

  it('leaves out a French prize winner Goodreads lists in its English translation, unless the French edition is known', () => {
    const list = entries(
      'gr:award:goncourt',
      'award',
      'literary-fiction',
      [
        fr(1),
        fr(2, { editionLanguage: 'english' }),
        fr(3, { editionLanguage: 'french' }),
        fr(4, { editionLanguage: 'english', frTitle: 'Le titre' }),
        fr(5),
      ],
      won('Prix Goncourt', 2026),
    );
    expect(ids(shelf(buildShelves(input(list, { tab: 'literary-fiction' })), 'award-winners').picks)).toEqual([1, 3, 4, 5]);
  });

  it('says when a genre has no French prize, and shows the newest French prize winners of every genre', () => {
    const list = entries('gr:award:goncourt', 'award', 'literary-fiction', [fr(1), fr(2), fr(3), fr(4)], won('Prix Goncourt', 2026));
    const winners = shelf(buildShelves(input(list, { tab: 'horror' })), 'award-winners');
    expect(winners.notice).toEqual({ key: 'noGenrePrize', params: { lang: 'fr', genre: 'horror' } });
    expect(ids(winners.picks)).toEqual([1, 2, 3, 4]);
  });

  it('keeps only public lists with a French name in French; with fewer than four it says so, without repeating the prize winners', () => {
    const lists = [storedList('1', { fantasy: 1 }), { ...storedList('2', { fantasy: 2 }), title: 'Les meilleurs romans de fantasy' }];
    const prizes = entries('wp:award:imaginales', 'award', 'fantasy', [fr(1), fr(2), fr(3), fr(4)], won('Prix Imaginales', 2026));
    const shelves = buildShelves(input(prizes, { lists }));
    const kept = shelf(shelves, 'public-lists');
    expect(kept.lists).toEqual([]);
    expect(kept.notice).toEqual({ key: 'noFrenchLists', params: { lang: 'fr', genre: 'fantasy' } });
    expect(kept.picks).toEqual([]);
    expect(ids(shelf(shelves, 'award-winners').picks)).toEqual([1, 2, 3, 4]);
    const many = [...Array(4)].map((_, index) => ({
      ...storedList(String(10 + index), { fantasy: index + 1 }),
      title: `Les meilleurs livres ${index}`,
    }));
    expect(shelf(buildShelves(input(prizes, { lists: many })), 'public-lists')).toMatchObject({ shape: 'lists', notice: null });
  });

  it("shows Livraddict readers' best rated for the tab as the French public lists when Goodreads has too few", () => {
    const readers = entries('la:top:fantasy', 'list', 'fantasy', [fr(11), fr(12), fr(13), fr(14), en(15)]);
    const lists = shelf(buildShelves(input(readers)), 'public-lists');
    expect(lists).toMatchObject({ shape: 'row', basis: { key: 'livraddict', params: {} }, notice: null });
    expect(ids(lists.picks)).toEqual([11, 12, 13, 14]);
  });

  it('shows what Paris reserves on the All tab, in French and in every language, never in English or on a genre tab', () => {
    const paris = entries('pa:reserved', 'list', 'all', [fr(21), fr(22), fr(23), fr(24)]);
    expect(ids(shelf(buildShelves(input(paris, { tab: 'all' })), 'paris-reads').picks)).toEqual([21, 22, 23, 24]);
    expect(shelf(buildShelves(input(paris, { tab: 'all', lang: 'all' })), 'paris-reads').basis).toEqual({ key: 'parisReserved', params: {} });
    expect(shelf(buildShelves(input(paris, { tab: 'all', lang: 'en' })), 'paris-reads')).toBeUndefined();
    expect(shelf(buildShelves(input(paris)), 'paris-reads')).toBeUndefined();
  });

  it('says there is no French new-release source rather than showing English books or repeating the prize winners', () => {
    const list = [
      ...entries('gr:new:fantasy', 'new', 'fantasy', [en(1), en(2), en(3), en(4)]),
      ...entries('gr:award:elbakin', 'award', 'fantasy', [fr(5), fr(6), fr(7), fr(8)], won('Prix Elbakin.net', 2020)),
    ];
    const releases = shelf(buildShelves(input(list)), 'new-releases');
    expect(releases.notice).toEqual({ key: 'noFrenchNew', params: { lang: 'fr', genre: 'fantasy' } });
    expect(releases.picks).toEqual([]);
  });

  it('shows a short French new-release row as it is, the notice only when it has no book', () => {
    const list = entries('bn:new', 'new', 'fantasy', [fr(31), fr(32)]);
    const releases = shelf(buildShelves(input(list)), 'new-releases');
    expect(ids(releases.picks)).toEqual([31, 32]);
    expect(releases.notice).toBeNull();
  });

  it("leaves a fallback row's books out when another row already shows them", () => {
    const list = entries('ap:chart:fr:all', 'chart', 'all', [fr(1), fr(2), fr(3), fr(4)]);
    const shelves = buildShelves(input(list, { tab: 'horror' }));
    expect(ids(shelf(shelves, 'top-week').picks)).toEqual([1, 2, 3, 4]);
    expect(shelf(shelves, 'top-month').picks).toEqual([]);
    expect(shelf(shelves, 'top-month').notice).toMatchObject({ key: 'rankingStarts' });
  });

  it('leaves out English editions France reads on Goodreads, unless their French edition is known', () => {
    const readInFrance = (id: number, extra: ItemPart = {}) => en(id, { languages: ['en', 'fr'], ...extra });
    const list = entries('gr:chart:fr:week', 'chart', 'all', [
      readInFrance(1),
      readInFrance(2, { frTitle: 'Quatrième aile' }),
      fr(3),
      readInFrance(4),
    ]);
    const shelves = buildShelves(input(list, { tab: 'all' }));
    expect(ids(shelf(shelves, 'top-week').picks)).toEqual([2, 3]);
    expect(shelves.flatMap((s) => [...s.picks, ...s.columns.flatMap((c) => c.picks)]).some((p) => [1, 4].includes(p.item.id))).toBe(false);
    expect(ids(shelf(buildShelves(input(list, { tab: 'all', lang: 'all' })), 'france').columns[0].picks)).toEqual([1, 2, 3, 4]);
  });

  it('keeps an empty core shelf on the page with its notice in English too, instead of dropping it', () => {
    const lists = shelf(buildShelves(input([], { lang: 'en' })), 'public-lists');
    expect(lists.notice).toEqual({ key: 'noLists', params: { lang: 'en', genre: 'fantasy' } });
  });
});

describe('Discover items in French', () => {
  const item = discoverEntry({
    id: 1,
    title: 'Fourth Wing',
    coverUrl: 'https://i.gr-assets.com/en.jpg',
    frTitle: 'Fourth Wing (édition française)',
    frCoverUrl: 'https://i.gr-assets.com/fr.jpg',
    frIsbn13: '9782017224468',
    language: 'en',
  });
  const owned = { bookIds: [], holdings: null, checking: false, requests: {} };
  const pick = { item: item.item, entry: item, rank: 1, movement: null };

  it('shows the French edition under Français, keeping the listed title, and requests it in French', () => {
    expect(toDiscoverItem(pick, [], owned, null, new Map(), true)).toMatchObject({
      title: 'Fourth Wing (édition française)',
      coverUrl: 'https://i.gr-assets.com/fr.jpg',
      isbn13: '9782017224468',
      originalTitle: 'Fourth Wing',
      language: 'fr',
      matched: true,
    });
    expect(toDiscoverItem(pick, [], owned, null, new Map(), false)).toMatchObject({ title: 'Fourth Wing', originalTitle: null, language: 'en' });
  });

  it('shows a winner known by title only without a Goodreads id', () => {
    const winner = discoverEntry({ id: 2, source: 'title', goodreadsId: 't:abc', title: 'Un printemps de sang' });
    expect(toDiscoverItem({ item: winner.item, entry: winner, rank: 1, movement: null }, [], owned, null, new Map())).toMatchObject({
      key: 't:abc',
      goodreadsId: null,
      matched: false,
    });
  });

  it('says a month ranking has not started when it would show the same books as the week', () => {
    const list = [
      ...entries('gr:chart:all:week', 'chart', 'all', [en(1), en(2), en(3), en(4)]),
      ...entries('gr:chart:all:month', 'chart', 'all', [en(1), en(2), en(3), en(4)]),
    ];
    const shelves = buildShelves(input(list, { tab: 'all', lang: 'all' }));
    expect(ids(shelf(shelves, 'top-week').picks)).toEqual([1, 2, 3, 4]);
    expect(shelf(shelves, 'top-month')).toMatchObject({ picks: [], notice: { key: 'rankingStarts', params: { period: 'month', nights: 0 } } });
  });

  it('shows the Livraddict book club on the All tab, and the Prix Livraddict winners among the French prizes', () => {
    const list = [
      ...entries('la:bookclub', 'list', 'all', [fr(31), fr(32), fr(33)]),
      ...entries('la:prix:2025', 'award', 'all', [fr(41), fr(42)], won('Prix Livraddict (Fantasy)', 2025)),
    ];
    const all = buildShelves(input(list, { tab: 'all', lang: 'all' }));
    expect(ids(shelf(all, 'book-club').picks)).toEqual([31, 32, 33]);
    expect(ids(shelf(all, 'france-prizes').picks)).toEqual([41, 42]);
    expect(shelf(buildShelves(input(list, { tab: 'all', lang: 'en' })), 'book-club')).toBeUndefined();
    expect(shelf(buildShelves(input(list, { tab: 'fantasy' })), 'book-club')).toBeUndefined();
  });
});
