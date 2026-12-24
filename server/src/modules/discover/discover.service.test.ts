import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { Permission, type DiscoverItem } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { GoodreadsRepository } from '../goodreads/goodreads.repository';
import { discoverEntry } from './discover.fixtures';
import type { DiscoverHistoryRepository } from './discover-history.repository';
import type { DiscoverItemsService } from './discover-items.service';
import { storedList } from './discover-refresh.test-helpers';
import { normalizeSources } from './discover-sources';
import type { DiscoverSourcesRepository } from './discover-sources.repository';
import type { DiscoverListsRepository, StoredDiscoverList } from './discover-lists.repository';
import { DiscoverPageCache } from './discover-page-cache';
import { DiscoverPageService } from './discover-page.service';
import { EMPTY_HISTORY, type ChartHistory } from './discover-rankings';
import type { DiscoverRefreshService } from './discover-refresh.service';
import type { ShelfPick } from './discover-shelf-input';
import type { DiscoverUserRepository } from './discover-user.repository';
import { DiscoverService } from './discover.service';
import type { DiscoverRepository, StoredDiscoverEntry } from './discover.repository';

const user = { id: 1, isSuperuser: false, permissions: [] } as unknown as RequestUser;

function book(id: number, extra: Record<string, unknown> = {}) {
  return { id, title: `Book ${id}`, genreTabs: ['fantasy' as const], avgRating: 3 + id / 10, ratingsCount: id * 100, ...extra };
}

function feed(feedKey: string, shelf: StoredDiscoverEntry['shelf'], tab: string, ids: number[]) {
  return ids.map((id, index) => discoverEntry(book(id), { feedKey, shelf, tab, rank: index + 1 }));
}

function setup(
  options: {
    entries?: StoredDiscoverEntry[];
    preferences?: Record<string, unknown> | null;
    held?: Record<string, number[]>;
    read?: number[];
    sources?: Record<string, unknown>;
    lists?: StoredDiscoverList[];
  } = {},
) {
  const entries = options.entries ?? [];
  // Stands in for the row lock: each edit reads, waits a turn, then writes, one after another.
  let stored: Record<string, unknown> | null = options.preferences ?? null;
  let queue: Promise<unknown> = Promise.resolve();
  function lockedEdit(_userId: number, edit: (data: Record<string, unknown> | null) => Record<string, unknown>) {
    const run = queue.then(async () => {
      const read = stored;
      await new Promise((resolve) => setTimeout(resolve, 0));
      stored = edit(read);
      return stored;
    });
    queue = run.catch(() => undefined);
    return run;
  }
  const repo = {
    entries: vi.fn((filter: { feedKeys?: string[]; shelves?: readonly string[] }) =>
      Promise.resolve(
        entries.filter((entry) =>
          filter.feedKeys ? filter.feedKeys.includes(entry.feedKey) : !filter.shelves || filter.shelves.includes(entry.shelf),
        ),
      ),
    ),
    itemsByIds: vi.fn(() => Promise.resolve([])),
    listFeeds: vi.fn(() =>
      Promise.resolve([
        { feedKey: 'gr:chart:all:week', lastAttemptAt: null, lastSuccessAt: new Date('2026-12-10T03:31:00Z'), lastError: 'HTTP 503', itemCount: 50 },
      ]),
    ),
  };
  const users = {
    readGenres: vi.fn(() => Promise.resolve([{ bookId: 1, genre: 'Fantasy' }])),
    readBooks: vi.fn(() =>
      Promise.resolve(
        (options.read ?? []).map((bookId) => ({
          bookId,
          title: null,
          authors: [],
          seriesName: null,
          seriesIndex: null,
          status: 'read',
          finishedAt: null,
        })),
      ),
    ),
    preferences: vi.fn(() => Promise.resolve(stored)),
    editPreferences: vi.fn(lockedEdit),
  };
  const toItem = (pick: ShelfPick) =>
    ({
      key: pick.item.goodreadsId,
      title: pick.item.title,
      bookIds: options.held?.[pick.item.goodreadsId] ?? [],
      holdings: null,
      avgRating: pick.item.avgRating,
      ratingsCount: pick.item.ratingsCount,
      publishedYear: pick.item.publishedYear,
      firstSeenAt: '2026-12-01T00:00:00Z',
      rank: pick.rank,
      award: null,
      description: pick.item.description,
      appearances: [],
    }) as unknown as DiscoverItem;
  const items = { prepare: vi.fn(() => Promise.resolve({ toItem, cards: [] })) };
  const history = { load: vi.fn<(needs: unknown[], limit: number) => Promise<ChartHistory>>(() => Promise.resolve(EMPTY_HISTORY)) };
  const cache = new DiscoverPageCache();
  const pages = new DiscoverPageService(
    repo as unknown as DiscoverRepository,
    history as unknown as DiscoverHistoryRepository,
    { all: () => Promise.resolve(options.lists ?? []) } as unknown as DiscoverListsRepository,
    users as unknown as DiscoverUserRepository,
    { findSnapshot: () => Promise.resolve(null) } as unknown as GoodreadsRepository,
    items as unknown as DiscoverItemsService,
    cache,
    { settings: () => Promise.resolve(normalizeSources(options.sources ?? null)) } as unknown as DiscoverSourcesRepository,
  );
  pages.now = () => new Date(2026, 11, 10, 12).getTime();
  const discover = new DiscoverService(repo as unknown as DiscoverRepository, users as unknown as DiscoverUserRepository, pages, {
    status: () => ({ running: false }),
  } as unknown as DiscoverRefreshService);
  return { pages, discover, items, users, repo, history, cache };
}

describe('DiscoverPageService', () => {
  const entries = [
    ...feed('gr:most_read:fantasy', 'trending', 'fantasy', [1, 2, 3, 4, 5]),
    ...feed('gr:new:fantasy', 'new', 'fantasy', [6, 7, 8, 9]),
    ...feed('gr:popular:fantasy', 'popular', 'fantasy', [10, 11, 12]),
  ];

  it('shows shelves of four books or more in her order, leaves hidden ones out, and asks about ownership once', async () => {
    const { pages, items } = setup({ entries, preferences: { order: ['new-releases', 'top-week'], hidden: ['for-you'] } });
    const page = await pages.page(user, 'fantasy', 'all');
    expect(page.shelves.map((shelf) => shelf.id).slice(0, 2)).toEqual(['new-releases', 'top-week']);
    expect(page.shelves.map((shelf) => shelf.id)).not.toContain('for-you');
    expect(page.shelves.slice(2).every((shelf) => shelf.notice !== null)).toBe(true);
    expect(page.shelves[1]).toMatchObject({ shape: 'ranking', total: 5, basis: { key: 'goodreadsGenreWeek' } });
    expect(page.preferences.hidden).toEqual(['for-you']);
    expect(items.prepare).toHaveBeenCalledTimes(1);
  });

  it('shows what Paris library members reserve on the All tab, a reader list stored with the public lists', async () => {
    const paris = [1, 2, 3, 4].map((id) =>
      discoverEntry(
        { id: 900 + id, goodreadsId: `p${id}`, title: `Paris ${id}`, language: 'fr' },
        { feedKey: 'pa:reserved', shelf: 'list', tab: 'all', rank: id },
      ),
    );
    const { pages } = setup({ entries: [...entries, ...paris] });
    const page = await pages.page(user, 'all', 'all');
    const shelf = page.shelves.find((entry) => entry.id === 'paris-reads');
    expect(shelf?.items.map((item) => item.key)).toEqual(['p1', 'p2', 'p3', 'p4']);
  });

  it('shows what the Livraddict book club reads on the All tab once Livraddict is on, a reader list stored with the public lists', async () => {
    const club = [1, 2, 3, 4].map((id) =>
      discoverEntry(
        { id: 950 + id, goodreadsId: `c${id}`, title: `Club ${id}`, language: 'fr' },
        { feedKey: 'la:bookclub', shelf: 'list', tab: 'all', rank: id },
      ),
    );
    const { pages } = setup({ entries: [...entries, ...club], sources: { disabled: [] } });
    const page = await pages.page(user, 'all', 'all');
    const shelf = page.shelves.find((entry) => entry.id === 'book-club');
    expect(shelf?.items.map((item) => item.key)).toEqual(['c1', 'c2', 'c3', 'c4']);
  });

  it('shows a coming soon row of fewer than four books, without a notice', async () => {
    const { pages } = setup({ entries: [...entries, ...feed('bn:soon', 'soon', 'fantasy', [21, 22])] });
    const page = await pages.page(user, 'fantasy', 'all');
    const soon = page.shelves.find((shelf) => shelf.id === 'coming-soon');
    expect(soon?.items.map((item) => item.title)).toHaveLength(2);
    expect(soon?.notice).toBeNull();
  });

  it('keeps blurbs off cards that do not draw them, while the hero keeps its own', async () => {
    const withBlurbs = entries.map((entry) => ({ ...entry, item: { ...entry.item, description: `About ${entry.item.title}` } }));
    const { pages } = setup({ entries: withBlurbs });
    const page = await pages.page(user, 'fantasy', 'all');
    expect(page.shelves.flatMap((shelf) => shelf.items).every((item) => item.description === null)).toBe(true);
    expect(page.hero[0].item.description).toBe('About Book 1');
  });

  it('features up to five books from different shelves, none she holds, the same all day', async () => {
    const { pages } = setup({ entries, held: { '1001': [5] } });
    const first = await pages.page(user, 'fantasy', 'all');
    const again = await pages.page(user, 'fantasy', 'all');
    expect(first.hero.map((pick) => pick.reason)).toEqual(['top-week', 'new-release', 'for-you']);
    expect(first.hero[0]).toMatchObject({ params: { rank: 2 }, item: { key: '1002' } });
    expect(new Set(first.hero.map((pick) => pick.item.key)).size).toBe(first.hero.length);
    expect(again.hero.map((pick) => pick.item.key)).toEqual(first.hero.map((pick) => pick.item.key));
  });

  it('leaves out of the personal shelves the books she holds and has read', async () => {
    const { pages } = setup({ entries, held: { '1001': [5], '1002': [6] }, read: [5] });
    const page = await pages.page(user, 'fantasy', 'all');
    const forYou = page.shelves.find((shelf) => shelf.key === 'for-you')!;
    expect(forYou.items.map((item) => item.key)).not.toContain('1001');
    expect(forYou.total).toBe(forYou.items.length);
    const grid = await pages.grid(user, forYou.id, 'fantasy', 'all', 'rank');
    expect(grid.items.map((item) => item.key)).not.toContain('1001');
    expect(grid.items).toHaveLength(forYou.total);
    expect(forYou.items.map((item) => item.key)).toContain('1002');
    expect(page.shelves.find((shelf) => shelf.key === 'top-week')!.items.map((item) => item.key)).toContain('1001');
  });

  it('reads the shared part of a tab once a day, her own part on every request, and again after the cache is dropped', async () => {
    const { pages, repo, users, history, cache } = setup({ entries });
    await pages.page(user, 'fantasy', 'all');
    await pages.page(user, 'fantasy', 'fr');
    await pages.grid(user, 'top-week', 'fantasy', 'all', 'rank');
    expect(repo.entries).toHaveBeenCalledTimes(2);
    expect(history.load).toHaveBeenCalledTimes(1);
    expect(history.load.mock.calls[0][0]).toHaveLength(16);
    expect(users.readBooks).toHaveBeenCalledTimes(3);
    await pages.page(user, 'all', 'all');
    expect(history.load).toHaveBeenCalledTimes(2);
    cache.clear();
    await pages.page(user, 'fantasy', 'all');
    expect(history.load).toHaveBeenCalledTimes(3);
  });

  it('opens a full shelf in the order asked for, and refuses an unknown shelf or tab', async () => {
    const { pages } = setup({ entries });
    const grid = await pages.grid(user, 'top-week', 'fantasy', 'all', 'ratings');
    expect(grid.items.map((item) => item.key)).toEqual(['1005', '1004', '1003', '1002', '1001']);
    await expect(pages.grid(user, 'nope', 'fantasy', 'all', 'rank')).rejects.toBeInstanceOf(NotFoundException);
    await expect(pages.page(user, 'cooking', 'all')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('DiscoverService', () => {
  it('orders tabs by what she read, and keeps feed errors for those who may refresh', async () => {
    const { discover } = setup();
    const plain = await discover.overview(user);
    expect(plain.tabs.slice(0, 2).map((tab) => tab.key)).toEqual(['all', 'fantasy']);
    expect(plain.feeds[0]).toMatchObject({ key: 'gr:chart:all:week', lastError: null, itemCount: 50 });
    const admin = await discover.overview({ ...user, permissions: [Permission.ManageMetadataConfig] } as unknown as RequestUser);
    expect(admin.feeds[0].lastError).toBe('HTTP 503');
  });

  it('saves shelf choices made whole, and refuses unknown shelves', async () => {
    const { discover, users } = setup();
    const saved = await discover.savePreferences(user, { order: ['hidden-gems'], hidden: ['top-year'] });
    expect(saved.order[0]).toBe('hidden-gems');
    expect(users.editPreferences).toHaveBeenCalledWith(1, expect.any(Function));
    expect(await users.preferences()).toEqual({
      order: saved.order,
      hidden: ['top-year'],
      hiddenBooks: [],
      hiddenAuthors: [],
      hiddenLists: [],
    });
    await expect(discover.savePreferences(user, { order: ['x'], hidden: [] })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('keeps every hide when hides and a shelf save overlap, each one edit under the lock', async () => {
    const { discover, users } = setup({ preferences: { hiddenBooks: [{ key: '1', label: 'One', hiddenAt: '2026-12-11T17:00:00.000Z' }] } });

    const [first, , author] = await Promise.all([
      discover.hide(user, 'books', { key: '2', label: 'Two' }),
      discover.hide(user, 'books', { key: '3', label: 'Three' }),
      discover.hide(user, 'authors', { key: 'Ann Author', label: 'Ann Author' }),
      discover.savePreferences(user, { order: ['hidden-gems'], hidden: ['top-year'] }),
    ]);

    expect(first.hiddenBooks.map((entry) => entry.key)).toEqual(['1', '2']);
    expect(author.hiddenAuthors).toEqual([expect.objectContaining({ key: 'ann author', label: 'Ann Author' })]);
    const kept = await discover.preferences(user);
    expect(kept.hiddenBooks.map((entry) => entry.key)).toEqual(['1', '2', '3']);
    expect(kept.hiddenAuthors.map((entry) => entry.key)).toEqual(['ann author']);
    expect(kept).toMatchObject({ hidden: ['top-year'] });
    expect(kept.order[0]).toBe('hidden-gems');
    expect(users.editPreferences).toHaveBeenCalledTimes(4);

    const shown = await discover.unhide(user, 'authors', 'Ann Author');
    expect(shown.hiddenAuthors).toEqual([]);
    expect((await discover.preferences(user)).hiddenBooks).toHaveLength(3);
  });

  it('leaves out what a turned-off source brought, and says which sources are off', async () => {
    const entries = [...feed('gr:chart:all:week', 'chart', 'all', [1, 2, 3, 4]), ...feed('pa:reserved', 'list', 'all', [5, 6, 7, 8])];
    const { pages, items } = setup({ entries, sources: { disabled: ['goodreads-charts'] } });
    const page = await pages.page(user, 'all', 'all');
    expect(page.disabledSources).toEqual(['goodreads-charts']);
    const prepared = (items.prepare.mock.calls[0] as unknown as [unknown, { id: number }[]])[1].map((item) => item.id);
    expect(prepared).not.toContain(1);
  });

  it('leaves out the public lists she hid', async () => {
    const lists = ['1', '2', '3', '4', '5'].map((id) => storedList(id, { fantasy: Number(id) }));
    const shown = async (preferences: Record<string, unknown> | null) => {
      const page = await setup({ lists, preferences }).pages.page(user, 'fantasy', 'all');
      return page.shelves.find((shelf) => shelf.key === 'public-lists')?.lists.map((list) => list.id);
    };
    expect(await shown(null)).toEqual(['1', '2', '3', '4', '5']);
    expect(await shown({ hiddenLists: [{ key: '1', label: 'List 1', hiddenAt: '2026-12-11T17:00:00.000Z' }] })).toEqual(['2', '3', '4', '5']);
  });
});
