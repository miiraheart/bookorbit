import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { MetadataCandidate } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { GoodreadsRepository } from '../goodreads/goodreads.repository';
import type { MetadataFetchService } from '../metadata-fetch/metadata-fetch.service';
import { discoverItem } from './discover.fixtures';
import { DiscoverBookService } from './discover-book.service';
import type { DiscoverItemsService } from './discover-items.service';
import { DiscoverPace, DiscoverPausedError } from './discover-pace';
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
    fallback?: MetadataCandidate | null;
    pace?: DiscoverPace;
  } = {},
) {
  let clock = NOW;
  const saved: string[] = [];
  const lookedUpAt: number[] = [];
  const stored = options.stored ?? [discoverItem({ id: 1, authors: ['Ann Author'] })];
  const repo = { itemsByGoodreadsIds: vi.fn((ids: string[]) => Promise.resolve(stored.filter((item) => ids.includes(item.goodreadsId)))) };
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
    bestCandidate: vi.fn(() => Promise.resolve(options.fallback ?? null)),
    lookupById: vi.fn(() => {
      lookedUpAt.push(clock);
      return options.lookup ? options.lookup() : Promise.resolve({ candidate });
    }),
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
  it('answers with the stored book at once, without waiting for any lookup, and says the details are on their way', async () => {
    const { service, metadata } = setup();
    const detail = await service.book(user(), '1001');
    expect(metadata.lookupById).not.toHaveBeenCalled();
    expect(detail).toMatchObject({ detailStatus: 'pending', authorId: 42, candidate: null, item: { key: '1001' } });
    const kept = setup({ cached: { candidate, fetchedAt: new Date(NOW - DAY) } });
    expect(await kept.service.book(user(), '1001')).toMatchObject({ detailStatus: 'cached', candidate: { pageCount: 320 } });
  });

  it('looks a book up through the Goodreads metadata lookup once and keeps it', async () => {
    const { service, metadata, saved } = setup();
    const detail = await service.details(user(), '1001');
    expect(metadata.lookupById).toHaveBeenCalledWith('goodreads', '1001');
    expect(saved).toEqual(['1001']);
    expect(detail).toMatchObject({ detailStatus: 'fetched', candidate: { pageCount: 320 } });
  });

  it('falls back to Google Books and Open Library, by ISBN when known, when Goodreads has nothing, and keeps that only for a while', async () => {
    const found = { provider: 'google', providerId: 'g1', title: 'Book 1', description: 'From Google' } as MetadataCandidate;
    const stored = [discoverItem({ id: 1, authors: ['Ann Author'], frIsbn13: '9782070000001' })];
    const { service, metadata, saved } = setup({ stored, lookup: unavailable, fallback: found });
    expect(await service.details(user(), '1001', true)).toMatchObject({ detailStatus: 'fallback', candidate: { description: 'From Google' } });
    expect(metadata.bestCandidate).toHaveBeenLastCalledWith({ title: 'Book 1', author: 'Ann Author', isbn: '9782070000001' }, [
      'google',
      'openLibrary',
    ]);
    // The French edition's ISBN only on a French sheet: elsewhere the book is searched by title and author.
    await service.details(user(2), '1001');
    expect(metadata.bestCandidate).toHaveBeenLastCalledWith({ title: 'Book 1', author: 'Ann Author', isbn: undefined }, ['google', 'openLibrary']);
    expect(saved).toEqual([]);
  });

  it('falls back too when the Goodreads allowance is spent, without asking Goodreads', async () => {
    const found = { provider: 'openLibrary', providerId: 'o1', title: 'Book 1', description: 'From Open Library' } as MetadataCandidate;
    const stored = Array.from({ length: 22 }, (_, n) => discoverItem({ id: n + 1 }));
    const { service, metadata } = setup({ stored, fallback: found });
    for (let n = 1; n <= 20; n += 1) expect((await service.details(user(1), String(1000 + n))).detailStatus).toBe('fetched');
    expect(metadata.lookupById).toHaveBeenCalledTimes(20);
    expect(await service.details(user(1), '1021')).toMatchObject({ detailStatus: 'fallback', candidate: { description: 'From Open Library' } });
    expect(metadata.lookupById).toHaveBeenCalledTimes(20);
  });

  it('keeps the stored blurb when the fallback has none', async () => {
    const found = { provider: 'openLibrary', providerId: 'o1', title: 'Book 1', pageCount: 210 } as MetadataCandidate;
    const stored = [discoverItem({ id: 1, description: 'The feed blurb' })];
    const { service } = setup({ stored, lookup: unavailable, fallback: found });
    expect(await service.details(user(), '1001')).toMatchObject({
      detailStatus: 'fallback',
      candidate: { pageCount: 210, description: 'The feed blurb' },
    });
  });

  it('remembers what the fallback found, so opening the book again asks no outside source', async () => {
    const found = { provider: 'google', providerId: 'g1', title: 'Book 1', description: 'From Google' } as MetadataCandidate;
    const { service, metadata, advance } = setup({ lookup: unavailable, fallback: found });
    await service.details(user(), '1001');
    expect(await service.details(user(2), '1001')).toMatchObject({ detailStatus: 'fallback', candidate: { description: 'From Google' } });
    expect(metadata.bestCandidate).toHaveBeenCalledTimes(1);
    advance(6 * HOUR + 1);
    await service.details(user(), '1001');
    expect(metadata.bestCandidate).toHaveBeenCalledTimes(2);
  });

  it('limits fallback searches per user like Goodreads lookups', async () => {
    const stored = Array.from({ length: 22 }, (_, n) => discoverItem({ id: n + 1 }));
    const { service, metadata } = setup({ stored, lookup: unavailable });
    for (let n = 1; n <= 20; n += 1) await service.details(user(1), String(1000 + n));
    expect(metadata.bestCandidate).toHaveBeenCalledTimes(20);
    expect(await service.details(user(1), '1021')).toMatchObject({ detailStatus: 'rate-limited', candidate: null });
    expect(metadata.bestCandidate).toHaveBeenCalledTimes(20);
  });

  it('shares a Goodreads lookup still on its way with a second caller, who is not charged for it', async () => {
    let answer!: (found: { candidate: MetadataCandidate }) => void;
    let hold = false;
    const stored = Array.from({ length: 21 }, (_, n) => discoverItem({ id: n + 1 }));
    const { service, metadata } = setup({
      stored,
      lookup: () => (hold ? new Promise((resolve) => (answer = resolve)) : Promise.resolve({ candidate })),
    });
    for (let n = 1; n <= 20; n += 1) await service.details(user(2), String(1000 + n));
    hold = true;
    const first = service.details(user(1), '1021');
    await vi.waitFor(() => expect(metadata.lookupById).toHaveBeenCalledTimes(21));
    const second = service.details(user(2), '1021');
    answer({ candidate });
    expect(await first).toMatchObject({ detailStatus: 'fetched', candidate: { pageCount: 320 } });
    expect(await second).toMatchObject({ detailStatus: 'fetched', candidate: { pageCount: 320 } });
    expect(metadata.lookupById).toHaveBeenCalledTimes(21);
  });

  it('keeps the old details for a second caller too when the lookup they share finds nothing', async () => {
    let answer!: (found: null) => void;
    const { service, metadata } = setup({
      cached: { candidate, fetchedAt: new Date(NOW - 31 * DAY) },
      lookup: () => new Promise((resolve) => (answer = resolve)),
    });
    const first = service.details(user(1), '1001');
    await vi.waitFor(() => expect(metadata.lookupById).toHaveBeenCalledTimes(1));
    const second = service.details(user(2), '1001');
    answer(null);
    const kept = { detailStatus: 'cached', candidate: { pageCount: 320 } };
    expect(await first).toMatchObject(kept);
    expect(await second).toMatchObject(kept);
    expect(metadata.bestCandidate).not.toHaveBeenCalled();
  });

  it('asks the fallback again after a miss, since a provider may only have timed out', async () => {
    const { service, metadata } = setup({ lookup: unavailable, fallback: null });
    expect(await service.details(user(), '1001')).toMatchObject({ detailStatus: 'unavailable', candidate: null });
    await service.details(user(), '1001');
    expect(metadata.bestCandidate).toHaveBeenCalledTimes(2);
  });

  it('does not count a pause that starts while a lookup waits as a failure of the book', async () => {
    const pace = new DiscoverPace();
    vi.spyOn(pace, 'spaced').mockRejectedValueOnce(new DiscoverPausedError(NOW + HOUR));
    const { service, metadata } = setup({ pace });
    expect((await service.details(user(), '1001')).detailStatus).toBe('unavailable');
    expect(await service.details(user(), '1001')).toMatchObject({ detailStatus: 'fetched' });
    expect(metadata.lookupById).toHaveBeenCalledTimes(1);
  });

  it('answers from what it kept for 30 days, then looks again', async () => {
    const fresh = setup({ cached: { candidate, fetchedAt: new Date(NOW - 29 * DAY) } });
    expect((await fresh.service.details(user(), '1001')).detailStatus).toBe('cached');
    expect(fresh.metadata.lookupById).not.toHaveBeenCalled();
    const old = setup({ cached: { candidate, fetchedAt: new Date(NOW - 31 * DAY) } });
    expect((await old.service.details(user(), '1001')).detailStatus).toBe('fetched');
  });

  it('remembers a failed lookup for six hours instead of asking again', async () => {
    const { service, metadata, saved, advance } = setup({ lookup: unavailable });
    expect(await service.details(user(), '1001')).toMatchObject({ detailStatus: 'unavailable', candidate: null });
    await service.details(user(2), '1001');
    expect(metadata.lookupById).toHaveBeenCalledTimes(1);
    advance(6 * HOUR + 1);
    await service.details(user(), '1001');
    expect(metadata.lookupById).toHaveBeenCalledTimes(2);
    expect(saved).toEqual([]);
  });

  it('spaces lookups like every other Goodreads request', async () => {
    const stored = [discoverItem({ id: 1 }), discoverItem({ id: 2 })];
    const { service, lookedUpAt } = setup({ stored });
    await service.details(user(), '1001');
    await service.details(user(), '1002');
    expect(lookedUpAt[1] - lookedUpAt[0]).toBeGreaterThanOrEqual(6_000);
  });

  it('sends nothing while Goodreads is paused', async () => {
    const pace = new DiscoverPace();
    pace.pause(NOW + HOUR);
    const { service, metadata } = setup({ pace });
    expect((await service.details(user(), '1001')).detailStatus).toBe('unavailable');
    expect(metadata.lookupById).not.toHaveBeenCalled();
  });

  it('stops looking up after 20 books in ten minutes for one user, and after 60 an hour for everyone', async () => {
    const stored = Array.from({ length: 70 }, (_, n) => discoverItem({ id: n + 1 }));
    const { service, metadata } = setup({ stored, lookup: unavailable });
    for (let n = 1; n <= 20; n += 1) await service.details(user(1), String(1000 + n));
    expect((await service.details(user(1), '1021')).detailStatus).toBe('rate-limited');
    for (let n = 21; n <= 60; n += 1) await service.details(user(2 + Math.floor((n - 21) / 20)), String(1000 + n));
    expect(metadata.lookupById).toHaveBeenCalledTimes(60);
    expect((await service.details(user(9), '1061')).detailStatus).toBe('rate-limited');
    expect(metadata.lookupById).toHaveBeenCalledTimes(60);
  });

  it('opens a book from her own Goodreads shelves that no feed lists, and nothing else', async () => {
    const { service, items, metadata } = setup({ stored: [], shelf: [{ goodreadsId: '555', title: 'Her Book', authors: ['Ann Author'] }] });
    await service.book(user(), '555');
    expect(items.prepare.mock.calls[0][1][0]).toMatchObject({ id: 0, goodreadsId: '555', title: 'Her Book' });
    await expect(service.book(user(), '999')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.details(user(), '999')).rejects.toBeInstanceOf(NotFoundException);
    expect(metadata.lookupById).not.toHaveBeenCalled();
  });

  it('refuses an id that is not a Goodreads book id', async () => {
    const { service } = setup();
    await expect(service.book(user(), '../1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.details(user(), '../1')).rejects.toBeInstanceOf(BadRequestException);
  });
});
