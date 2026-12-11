import { describe, expect, it } from 'vitest';
import type { DiscoverShelfKey } from '@bookorbit/types';

import { discoverEntry } from './discover.fixtures';
import { storedList } from './discover-refresh.test-helpers';
import { EMPTY_HISTORY } from './discover-rankings';
import { toDiscoverItem } from './discover-rows';
import type { ShelfInput } from './discover-shelf-input';
import { buildShelves } from './discover-shelves';
import { buildTaste } from './discover-taste';
import type { StoredDiscoverEntry, StoredDiscoverItem } from './discover.repository';

type ItemPart = Partial<StoredDiscoverItem>;

function entries(feedKey: string, shelf: StoredDiscoverEntry['shelf'], tab: string, items: ItemPart[], extra: Partial<StoredDiscoverEntry> = {}) {
  return items.map((item, index) => discoverEntry(item, { feedKey, shelf, tab, rank: index + 1, ...extra }));
}

const fr = (id: number, extra: ItemPart = {}): ItemPart => ({ id, title: `Livre ${id}`, genreTabs: ['fantasy'], languages: ['fr'], ...extra });
const en = (id: number, extra: ItemPart = {}): ItemPart => ({ id, title: `Book ${id}`, genreTabs: ['fantasy'], languages: ['en'], ...extra });
const won = (name: string, year: number) => ({ awardName: name, awardYear: year, awardRole: 'winner' as const });

function input(list: StoredDiscoverEntry[], extra: Partial<ShelfInput> = {}): ShelfInput {
  return {
    tab: 'fantasy',
    lang: 'fr',
    today: '2026-12-11',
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
  it("ranks a genre's French top 10 from the France chart, keeping that genre's books and numbering them anew", () => {
    const list = entries('gr:chart:fr:week', 'chart', 'all', [fr(1), fr(2, { genreTabs: ['romance'] }), fr(3), fr(4), fr(5)]);
    const week = shelf(buildShelves(input(list)), 'top-week');
    expect(ids(week.picks)).toEqual([1, 3, 4, 5]);
    expect(week.picks.map((p) => p.rank)).toEqual([1, 2, 3, 4]);
    expect(week.basis).toEqual({ key: 'frGenreChart', params: { period: 'week' } });
    expect(week.notice).toBeNull();
  });

  it('says when a genre has no French chart, and shows the France chart of every genre instead', () => {
    const list = entries('gr:chart:fr:month', 'chart', 'all', [
      fr(1),
      fr(2, { genreTabs: ['romance'] }),
      fr(3, { genreTabs: [] }),
      fr(4, { genreTabs: [] }),
    ]);
    const month = shelf(buildShelves(input(list, { tab: 'horror' })), 'top-month');
    expect(month.notice).toEqual({ key: 'noGenreChart', params: { lang: 'fr', genre: 'horror', period: 'month' } });
    expect(ids(month.picks)).toEqual([1, 2, 3, 4]);
    expect(month.basis).toEqual({ key: 'goodreadsChart', params: { period: 'month', country: 'fr' } });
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

  it('says when a genre has no French prize, and shows the newest French prize winners of every genre', () => {
    const list = entries('gr:award:goncourt', 'award', 'literary-fiction', [fr(1), fr(2), fr(3), fr(4)], won('Prix Goncourt', 2026));
    const winners = shelf(buildShelves(input(list, { tab: 'horror' })), 'award-winners');
    expect(winners.notice).toEqual({ key: 'noGenrePrize', params: { lang: 'fr', genre: 'horror' } });
    expect(ids(winners.picks)).toEqual([1, 2, 3, 4]);
  });

  it('keeps only public lists with a French name in French; with fewer than four it says so and shows French prize winners', () => {
    const lists = [storedList('1', { fantasy: 1 }), { ...storedList('2', { fantasy: 2 }), title: 'Les meilleurs romans de fantasy' }];
    const prizes = entries('wp:award:imaginales', 'award', 'fantasy', [fr(1), fr(2), fr(3), fr(4)], won('Prix Imaginales', 2026));
    const kept = shelf(buildShelves(input(prizes, { lists })), 'public-lists');
    expect(kept.lists).toEqual([]);
    expect(kept.notice).toEqual({ key: 'noFrenchLists', params: { lang: 'fr', genre: 'fantasy' } });
    expect(kept.shape).toBe('row');
    expect(ids(kept.picks)).toEqual([1, 2, 3, 4]);
    const many = [...Array(4)].map((_, index) => ({
      ...storedList(String(10 + index), { fantasy: index + 1 }),
      title: `Les meilleurs livres ${index}`,
    }));
    expect(shelf(buildShelves(input(prizes, { lists: many })), 'public-lists')).toMatchObject({ shape: 'lists', notice: null });
  });

  it('says there is no French new-release source rather than showing English books', () => {
    const list = [
      ...entries('gr:new:fantasy', 'new', 'fantasy', [en(1), en(2), en(3), en(4)]),
      ...entries('gr:award:elbakin', 'award', 'fantasy', [fr(5), fr(6), fr(7), fr(8)], won('Prix Elbakin.net', 2020)),
    ];
    const releases = shelf(buildShelves(input(list)), 'new-releases');
    expect(releases.notice).toEqual({ key: 'noFrenchNew', params: { lang: 'fr', genre: 'fantasy' } });
    expect(ids(releases.picks)).toEqual([5, 6, 7, 8]);
    expect(releases.basis).toEqual({ key: 'frenchPrizes', params: {} });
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
  const owned = { bookIds: [], possiblyOwnedBookId: null, possiblyOwnedTitle: null, requests: {} };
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
});
