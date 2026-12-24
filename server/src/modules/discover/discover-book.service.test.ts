import { BadRequestException, NotFoundException } from '@nestjs/common';
import { from } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import type { MetadataCandidate } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { GoodreadsRepository } from '../goodreads/goodreads.repository';
import type { MetadataFetchService } from '../metadata-fetch/metadata-fetch.service';
import { discoverItem } from './discover.fixtures';
import { DiscoverBookService } from './discover-book.service';
import type { DiscoverItemsService } from './discover-items.service';
import { DiscoverPace } from './discover-pace';
import type { DiscoverUserRepository, StoredBookDetail } from './discover-user.repository';
import type { DiscoverRepository, StoredDiscoverItem } from './discover.repository';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const user = (id = 1) => ({ id }) as RequestUser;
const candidate = { provider: 'goodreads', providerId: '1001', title: 'Book 1', description: '<p>Blurb</p>', pageCount: 320 } as MetadataCandidate;

function setup(
  options: {
    stored?: StoredDiscoverItem[];
    shelf?: Record<string, unknown>[];
    cached?: StoredBookDetail | null;
    lookup?: () => Promise<{ candidate: MetadataCandidate } | null>;
    pace?: DiscoverPace;
    found?: MetadataCandidate[];
    titleItem?: StoredDiscoverItem | null;
  } = {},
) {
  let clock = NOW;
  const saved: string[] = [];
  const lookedUpAt: number[] = [];
  const stored = options.stored ?? [discoverItem({ id: 1, authors: ['Ann Author'] })];
  const repo = {
    itemsByGoodreadsIds: vi.fn((ids: string[]) => Promise.resolve(stored.filter((item) => ids.includes(item.goodreadsId)))),
    titleItem: vi.fn(() => Promise.resolve(options.titleItem ?? null)),
  };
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
  const metadata = {
    lookupById: vi.fn(() => {
      lookedUpAt.push(clock);
      return options.lookup ? options.lookup() : Promise.resolve({ candidate });
    }),
    searchCandidates: vi.fn(() => from(options.found ?? [])),
  };
  const goodreads = { findSnapshot: vi.fn(() => Promise.resolve(options.shelf ? { items: options.shelf } : null)) };
  const pace = options.pace ?? new DiscoverPace();
  const service = new DiscoverBookService(
    repo as unknown as DiscoverRepository,
    users as unknown as DiscoverUserRepository,
    items as unknown as DiscoverItemsService,
    metadata as unknown as MetadataFetchService,
    goodreads as unknown as GoodreadsRepository,
    pace,
  );
  service.clock = {
    now: () => clock,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
  };
  return { service, metadata, saved, items, lookedUpAt, pace, advance: (ms: number) => (clock += ms) };
}

const unavailable = () => Promise.resolve(null);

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

  it('remembers a failed lookup for six hours instead of asking again, and still shows the stored book', async () => {
    const { service, metadata, saved, advance } = setup({ lookup: unavailable });
    expect(await service.book(user(), '1001')).toMatchObject({ detailStatus: 'unavailable', candidate: null, item: { key: '1001' } });
    await service.book(user(2), '1001');
    expect(metadata.lookupById).toHaveBeenCalledTimes(1);
    advance(6 * HOUR + 1);
    await service.book(user(), '1001');
    expect(metadata.lookupById).toHaveBeenCalledTimes(2);
    expect(saved).toEqual([]);
  });

  it('spaces lookups like every other Goodreads request', async () => {
    const stored = [discoverItem({ id: 1 }), discoverItem({ id: 2 })];
    const { service, lookedUpAt } = setup({ stored });
    await service.book(user(), '1001');
    await service.book(user(), '1002');
    expect(lookedUpAt[1] - lookedUpAt[0]).toBeGreaterThanOrEqual(6_000);
  });

  it('sends nothing while Goodreads is paused', async () => {
    const pace = new DiscoverPace();
    pace.pause(NOW + HOUR);
    const { service, metadata } = setup({ pace });
    expect((await service.book(user(), '1001')).detailStatus).toBe('unavailable');
    expect(metadata.lookupById).not.toHaveBeenCalled();
  });

  it('stops looking up after 20 books in ten minutes for one user, and after 60 an hour for everyone', async () => {
    const stored = Array.from({ length: 70 }, (_, n) => discoverItem({ id: n + 1 }));
    const { service, metadata } = setup({ stored, lookup: unavailable });
    for (let n = 1; n <= 20; n += 1) await service.book(user(1), String(1000 + n));
    expect((await service.book(user(1), '1021')).detailStatus).toBe('rate-limited');
    for (let n = 21; n <= 60; n += 1) await service.book(user(2 + Math.floor((n - 21) / 20)), String(1000 + n));
    expect(metadata.lookupById).toHaveBeenCalledTimes(60);
    expect((await service.book(user(9), '1061')).detailStatus).toBe('rate-limited');
    expect(metadata.lookupById).toHaveBeenCalledTimes(60);
  });

  it('opens a book from her own Goodreads shelves that no feed lists, and nothing else', async () => {
    const { service, items, metadata } = setup({ stored: [], shelf: [{ goodreadsId: '555', title: 'Her Book', authors: ['Ann Author'] }] });
    await service.book(user(), '555');
    expect(items.prepare.mock.calls[0][1][0]).toMatchObject({ id: 0, goodreadsId: '555', title: 'Her Book' });
    await expect(service.book(user(), '999')).rejects.toBeInstanceOf(NotFoundException);
    expect(metadata.lookupById).toHaveBeenCalledTimes(1);
  });

  it('refuses an id that is not a Goodreads book id', async () => {
    const { service } = setup();
    await expect(service.book(user(), '../1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('describes a book Goodreads cannot from Google Books or Open Library by its ISBN, the one with a synopsis first', async () => {
    const google = { provider: 'google', providerId: 'g1', title: 'Le Livre', description: null } as unknown as MetadataCandidate;
    const library = {
      provider: 'openLibrary',
      providerId: 'ol1',
      title: 'Le Livre',
      description: 'Une histoire',
      pageCount: 280,
    } as unknown as MetadataCandidate;
    const stored = [discoverItem({ id: 1, frIsbn13: '9782070000000' })];
    const { service, metadata, saved } = setup({ stored, lookup: unavailable, found: [google, library] });
    const detail = await service.book(user(), '1001');
    expect(metadata.searchCandidates).toHaveBeenCalledWith({ isbn: '9782070000000' }, ['google', 'openLibrary']);
    expect(detail).toMatchObject({ detailStatus: 'fetched', candidate: { providerId: 'ol1', pageCount: 280 } });
    expect(saved).toEqual(['fb:1001']);
  });

  it('opens a book kept by title only by its key, described by ISBN, never asking Goodreads', async () => {
    const key = 't:0123456789abcdef0123456789abcdef';
    const titleItem = discoverItem({
      id: 7,
      goodreadsId: key,
      source: 'title',
      title: 'Morsures',
      authors: ['Maxime Chattam'],
      frIsbn13: '9782226517692',
    });
    const found = [{ provider: 'google', providerId: 'g7', title: 'Morsures', description: 'Un thriller' } as unknown as MetadataCandidate];
    const { service, metadata } = setup({ titleItem, found });
    expect(await service.book(user(), key)).toMatchObject({
      detailStatus: 'fetched',
      item: { key },
      candidate: { providerId: 'g7' },
      authorId: null,
    });
    expect(metadata.lookupById).not.toHaveBeenCalled();
    const bare = setup({ titleItem: { ...titleItem, frIsbn13: null } });
    expect(await bare.service.book(user(), key)).toMatchObject({ detailStatus: 'unavailable', candidate: null });
    expect(bare.metadata.searchCandidates).toHaveBeenCalledWith({ title: 'Morsures', author: 'Maxime Chattam' }, ['google', 'openLibrary']);
    await expect(setup().service.book(user(), key)).rejects.toBeInstanceOf(NotFoundException);
  });
});
