import { describe, expect, it } from 'vitest';

import { discoverEntry } from './discover.fixtures';
import { EMPTY_HISTORY } from './discover-rankings';
import { splitReleases, stalestKeys } from './discover-releases';
import type { ShelfInput } from './discover-shelf-input';
import { buildShelves } from './discover-shelves';
import { defaultShelfOrder, normalizeSources, sourceOf } from './discover-sources';
import { buildTaste } from './discover-taste';
import type { StoredDiscoverEntry } from './discover.repository';

const NOW = Date.parse('2026-12-12T03:30:00Z');
const DAY = 24 * 60 * 60 * 1000;

const release = (isbn13: string, publishedDate: string) => ({ isbn13, title: isbn13, author: 'A', publisher: 'P', coverUrl: null, publishedDate });

function input(list: StoredDiscoverEntry[], extra: Partial<ShelfInput> = {}): ShelfInput {
  return {
    tab: 'literary-fiction',
    lang: 'fr',
    today: '2026-12-12',
    topTabs: ['literary-fiction'],
    entries: list,
    items: new Map(list.map((entry) => [entry.item.id, entry.item])),
    history: EMPTY_HISTORY,
    lists: [],
    taste: buildTaste(null, [], new Map()),
    ...extra,
  };
}

const french = (id: number) => ({
  id,
  title: `Livre ${id}`,
  genreTabs: ['literary-fiction' as const],
  languages: ['fr' as const],
  language: 'fr' as const,
});

describe('dated releases', () => {
  it('splits by today, counting a month from its first day, each ISBN once, and drops what is too old or too far ahead', () => {
    const books = [
      release('9782000000001', '2026-12-12'),
      release('9782000000002', '2026-12-13'),
      release('9782000000003', '2026-10'),
      release('9782000000004', '2027-01'),
      release('9782000000005', '2026-08-01'),
      release('9782000000006', '2027-09-01'),
      release('9782000000002', '2026-12-13'),
    ];
    const { recent, soon } = splitReleases(books, NOW, 75, 183);
    expect(recent.map((book) => book.isbn13)).toEqual(['9782000000001', '9782000000003']);
    expect(soon.map((book) => book.isbn13)).toEqual(['9782000000002', '9782000000004']);
  });

  it('picks the missing and oldest copies first and leaves fresh ones', async () => {
    const kept = new Map<string, unknown>([
      ['a', { fetchedAt: new Date(NOW - 10 * DAY).toISOString(), books: [] }],
      ['b', { fetchedAt: new Date(NOW - 1 * DAY).toISOString(), books: [] }],
      ['c', { fetchedAt: new Date(NOW - 5 * DAY).toISOString(), books: [] }],
    ]);
    const cache = { sources: () => Promise.resolve(kept), saveSource: () => Promise.resolve() };
    expect(await stalestKeys(cache, ['a', 'b', 'c', 'd'], 3, NOW, 4)).toEqual(['d', 'a', 'c']);
    expect(await stalestKeys(cache, ['a', 'b', 'c', 'd'], 9, NOW, 20)).toEqual(['d']);
  });

  it('shows a coming soon row in its feed order, next to new releases, and mixes her genres on the All tab', () => {
    const list = [
      ...[11, 12, 13, 14].map((id, index) =>
        discoverEntry(french(id), { feedKey: 'bn:soon', shelf: 'soon', tab: 'literary-fiction', rank: index + 1 }),
      ),
      ...[21, 22, 23, 24].map((id, index) =>
        discoverEntry(french(id), { feedKey: 'bn:new', shelf: 'new', tab: 'literary-fiction', rank: index + 1 }),
      ),
    ];
    const shelves = buildShelves(input(list));
    const soon = shelves.find((shelf) => shelf.key === 'coming-soon')!;
    expect(soon.picks.map((pick) => pick.item.id)).toEqual([11, 12, 13, 14]);
    expect(soon.basis).toEqual({ key: 'comingSoon', params: {} });
    expect(shelves.find((shelf) => shelf.key === 'new-releases')!.picks.map((pick) => pick.item.id)).toEqual([21, 22, 23, 24]);
    const all = buildShelves(input(list, { tab: 'all' })).find((shelf) => shelf.key === 'coming-soon')!;
    expect(all.basis?.key).toBe('comingSoonMix');
    expect(all.picks.map((pick) => pick.item.id)).toEqual([11, 12, 13, 14]);
  });

  it('files the BnF feeds under their source, read in the slow slot, coming soon right after new releases', () => {
    expect(sourceOf('bn:new')).toBe('bnf-nouveautes');
    expect(sourceOf('bn:soon')).toBe('bnf-nouveautes');
    expect(sourceOf('gb:soon:fantasy')).toBe('google-books');
    const order = defaultShelfOrder(normalizeSources(null));
    expect(order.indexOf('coming-soon')).toBeGreaterThan(order.indexOf('new-releases'));
  });
});
