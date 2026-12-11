import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { MetadataCandidate } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { MetadataFetchService } from '../metadata-fetch/metadata-fetch.service';
import { discoverItem } from './discover.fixtures';
import { DiscoverBookService } from './discover-book.service';
import type { DiscoverItemsService } from './discover-items.service';
import type { DiscoverUserRepository, StoredBookDetail } from './discover-user.repository';
import type { DiscoverRepository, StoredDiscoverItem } from './discover.repository';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const user = (id = 1) => ({ id }) as RequestUser;
const candidate = { provider: 'goodreads', providerId: '1001', title: 'Book 1', description: '<p>Blurb</p>', pageCount: 320 } as MetadataCandidate;

function setup(
  options: { stored?: StoredDiscoverItem[]; cached?: StoredBookDetail | null; lookup?: () => Promise<{ candidate: MetadataCandidate } | null> } = {},
) {
  const saved: string[] = [];
  const repo = { itemsByGoodreadsIds: vi.fn(() => Promise.resolve(options.stored ?? [discoverItem({ id: 1, authors: ['Ann Author'] })])) };
  const users = {
    bookDetail: vi.fn(() => Promise.resolve(options.cached ?? null)),
    saveBookDetail: vi.fn((id: string) => {
      saved.push(id);
      return Promise.resolve();
    }),
    authorIdByName: vi.fn((name: string) => Promise.resolve(name === 'Ann Author' ? 42 : null)),
  };
  const items = {
    prepare: vi.fn((_user: RequestUser, list: StoredDiscoverItem[]) =>
      Promise.resolve({ toItem: () => ({ key: list[0].goodreadsId, title: list[0].title }), cards: [] }),
    ),
  };
  const metadata = { lookupById: vi.fn(options.lookup ?? (() => Promise.resolve({ candidate }))) };
  const service = new DiscoverBookService(
    repo as unknown as DiscoverRepository,
    users as unknown as DiscoverUserRepository,
    items as unknown as DiscoverItemsService,
    metadata as unknown as MetadataFetchService,
  );
  service.now = () => NOW;
  return { service, metadata, saved, items };
}

describe('DiscoverBookService', () => {
  it('looks a book up through the Goodreads metadata lookup once, keeps it, and links its library author', async () => {
    const { service, metadata, saved } = setup();
    const detail = await service.book(user(), '1001');
    expect(metadata.lookupById).toHaveBeenCalledWith('goodreads', '1001');
    expect(saved).toEqual(['1001']);
    expect(detail).toMatchObject({ detailStatus: 'fetched', authorId: 42, candidate: { pageCount: 320 }, item: { key: '1001' } });
  });

  it('answers from what it kept for 30 days, then looks again', async () => {
    const fresh = setup({ cached: { candidate, fetchedAt: new Date(NOW - 29 * DAY) } });
    expect((await fresh.service.book(user(), '1001')).detailStatus).toBe('cached');
    expect(fresh.metadata.lookupById).not.toHaveBeenCalled();
    const old = setup({ cached: { candidate, fetchedAt: new Date(NOW - 31 * DAY) } });
    expect((await old.service.book(user(), '1001')).detailStatus).toBe('fetched');
  });

  it('keeps nothing when the lookup finds nothing, and still shows the stored book', async () => {
    const { service, saved } = setup({ lookup: () => Promise.resolve(null) });
    expect(await service.book(user(), '1001')).toMatchObject({ detailStatus: 'unavailable', candidate: null, item: { key: '1001' } });
    expect(saved).toEqual([]);
  });

  it('stops looking up after 20 books in ten minutes for one user, still showing what is stored', async () => {
    const { service, metadata } = setup({ lookup: () => Promise.resolve(null) });
    for (let n = 0; n < 20; n += 1) await service.book(user(1), '1001');
    expect((await service.book(user(1), '1001')).detailStatus).toBe('rate-limited');
    expect(metadata.lookupById).toHaveBeenCalledTimes(20);
    expect((await service.book(user(2), '1001')).detailStatus).toBe('unavailable');
  });

  it('opens a shared link to a book no feed lists any more from the lookup alone', async () => {
    const { service, items } = setup({ stored: [] });
    await service.book(user(), '1001');
    expect(items.prepare.mock.calls[0][1][0]).toMatchObject({ id: 0, goodreadsId: '1001', title: 'Book 1', description: null });
  });

  it('refuses an id that is not a Goodreads book id, and a book nothing knows', async () => {
    const { service } = setup();
    await expect(service.book(user(), '../1')).rejects.toBeInstanceOf(BadRequestException);
    const nothing = setup({ stored: [], lookup: () => Promise.resolve(null) });
    await expect(nothing.service.book(user(), '1001')).rejects.toBeInstanceOf(NotFoundException);
  });
});
