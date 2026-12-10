import { NotFoundException } from '@nestjs/common';
import { Permission } from '@bookorbit/types';
import { describe, expect, it, vi } from 'vitest';

import { PERMISSION_KEY } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { DiscoverAdminController } from './discover-admin.controller';
import type { DiscoverRefreshService } from './discover-refresh.service';
import { DiscoverController } from './discover.controller';
import { discoverEntry } from './discover.fixtures';
import { DiscoverService } from './discover.service';

const user = { id: 7, isSuperuser: false, permissions: [] as Permission[] } as RequestUser;
const metadataAdmin = { ...user, permissions: [Permission.ManageMetadataConfig] } as RequestUser;

function setup() {
  const entries = [
    discoverEntry({ id: 1, goodreadsId: '11', title: 'Owned (Saga, #1)' }, { rank: 1 }),
    discoverEntry({ id: 2, goodreadsId: '12' }, { rank: 2 }),
    discoverEntry(
      { id: 3, goodreadsId: '13', language: 'fr' },
      { shelf: 'award', feedKey: 'gr:award:goncourt', awardName: 'Prix Goncourt', awardYear: 2026, awardRole: 'winner' },
    ),
  ];
  const repo = {
    entries: vi.fn().mockResolvedValue(entries),
    entriesOfItems: vi.fn().mockResolvedValue(entries),
    listFeeds: vi.fn().mockResolvedValue([
      {
        feedKey: 'gr:most_read:fantasy',
        lastAttemptAt: new Date('2026-12-10T03:31:00Z'),
        lastSuccessAt: new Date('2026-12-10T03:31:00Z'),
        lastError: null,
        itemCount: 40,
      },
      { feedKey: 'gr:award:booker', lastAttemptAt: new Date('2026-12-10T03:40:00Z'), lastSuccessAt: null, lastError: 'HTTP 503', itemCount: 0 },
    ]),
    readGenres: vi.fn().mockResolvedValue([{ bookId: 5, genre: 'Fantasy' }]),
  };
  const goodreads = {
    findSnapshot: vi.fn().mockResolvedValue({ items: [{ goodreadsId: '11', bookIds: [50, 99], shelves: ['read'] }] }),
    findRequests: vi.fn().mockResolvedValue(new Map()),
  };
  const requests = {
    checkAvailability: vi.fn((queries: unknown[]) =>
      Promise.resolve(queries.map(() => ({ ownedBookId: null, existingRequestId: null, existingRequestStatus: null, alreadySubscribed: false }))),
    ),
  };
  const books = { findCardsByIds: vi.fn((_: RequestUser, ids: number[]) => Promise.resolve(ids.filter((id) => id !== 99).map((id) => ({ id })))) };
  const refresh = { status: vi.fn().mockReturnValue({ running: false }) };
  const service = new DiscoverService(repo as never, goodreads as never, requests as never, books as never, refresh as never);
  return { service, repo, goodreads, requests, books };
}

describe('DiscoverService', () => {
  it('builds a tab with one availability call, synced copies, visible cards only, and a featured book not held', async () => {
    const { service, requests, repo } = setup();
    const page = await service.tab(user, 'fantasy', 'all');
    expect(repo.entries).toHaveBeenCalledWith('fantasy');
    expect(requests.checkAvailability).toHaveBeenCalledTimes(1);
    const queries = requests.checkAvailability.mock.calls[0][0] as { title: string; providerKey: string; providerId: string; language: string }[];
    expect(queries).toHaveLength(6);
    expect(queries[0]).toMatchObject({ title: 'Owned', providerKey: 'goodreads', providerId: '11', language: 'en' });
    const [trending, awards] = page.rows;
    expect(trending.items.map((item) => item.goodreadsId)).toEqual(['11', '12']);
    expect(trending.items[0].bookIds).toEqual([50]);
    expect(awards.items[0]).toMatchObject({ goodreadsId: '13', award: { key: 'goncourt', name: 'Prix Goncourt', year: 2026, role: 'winner' } });
    expect(page.cards.map((card) => card.id)).toEqual([50]);
    expect(page.featured?.goodreadsId).toBe('12');
  });

  it('has no trending row in French, and says it is unavailable rather than empty', async () => {
    const { service } = setup();
    const page = await service.tab(user, 'all', 'fr');
    expect(page.rows[0]).toEqual({ kind: 'trending', available: false, items: [] });
    expect(page.rows[1].items.map((item) => item.goodreadsId)).toEqual(['13']);
    expect(page.featured?.goodreadsId).toBe('13');
  });

  it('refuses an unknown tab', async () => {
    const { service } = setup();
    await expect(service.tab(user, 'cookbooks', 'all')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('orders tabs by what this user read, and reports each feed and the language sources', async () => {
    const { service, repo } = setup();
    const overview = await service.overview(metadataAdmin);
    expect(repo.readGenres).toHaveBeenCalledWith(7, [50, 99]);
    expect(overview.tabs.slice(0, 2).map((tab) => tab.key)).toEqual(['all', 'fantasy']);
    expect(overview.refreshedAt).toBe('2026-12-10T03:31:00.000Z');
    expect(overview.feeds[1]).toEqual({
      key: 'gr:award:booker',
      lastAttemptAt: '2026-12-10T03:40:00.000Z',
      lastSuccessAt: null,
      lastError: 'HTTP 503',
      itemCount: 0,
    });
    expect(overview.availability).toEqual({ trending: { en: true, fr: false }, awards: { en: true, fr: true } });
  });

  it('keeps the feed error text for those who may refresh, and gives others the counts only', async () => {
    const { service } = setup();
    const plain = await service.overview(user);
    expect(plain.feeds.map((feed) => feed.lastError)).toEqual([null, null]);
    expect(plain.feeds[1]).toMatchObject({ key: 'gr:award:booker', lastAttemptAt: '2026-12-10T03:40:00.000Z', itemCount: 0 });
    const superuser = await service.overview({ ...user, isSuperuser: true } as RequestUser);
    expect(superuser.feeds[1].lastError).toBe('HTTP 503');
  });
});

describe('Discover controllers', () => {
  it('lets any signed-in user read the page, and only metadata admins start a refresh', () => {
    expect(Reflect.getMetadata(PERMISSION_KEY, DiscoverController)).toBeUndefined();
    expect(Reflect.getMetadata(PERMISSION_KEY, DiscoverController.prototype.tab)).toBeUndefined();
    expect(Reflect.getMetadata(PERMISSION_KEY, DiscoverAdminController)).toBe(Permission.ManageMetadataConfig);
  });

  it('starts a full refresh from the admin route', () => {
    const refresh = { start: vi.fn().mockReturnValue({ running: true }), status: vi.fn() };
    const controller = new DiscoverAdminController(refresh as unknown as DiscoverRefreshService);
    expect(controller.start()).toEqual({ running: true });
    expect(refresh.start).toHaveBeenCalledWith(true);
  });
});
