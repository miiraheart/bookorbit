import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import type { RequestUser } from '../../common/types/request-user';
import type { DiscoverItemsService } from './discover-items.service';
import type { DiscoverUserRepository } from './discover-user.repository';
import type { DiscoverListsRepository, StoredDiscoverList } from './discover-lists.repository';
import { DiscoverListsService } from './discover-lists.service';
import { DiscoverOnDemandService, DiscoverUserLimitError } from './discover-on-demand.service';
import { DiscoverPace } from './discover-pace';
import { DiscoverPageCache } from './discover-page-cache';
import { discoverEntry } from './discover.fixtures';
import { DAY, fixture, NOW, quietNight, setup as refreshSetup, storedList } from './discover-refresh.test-helpers';
import type { FeedResult } from './discover-feeds';
import type { DiscoverRepository, ReplaceFeedOptions } from './discover.repository';

const user = (id: number) => ({ id }) as RequestUser;

function setup(
  given: StoredDiscoverList | StoredDiscoverList[],
  answer: (path: string) => { status: number; body: string } = () => ({ status: 200, body: fixture('list-show-best-books.html') }),
  pace = new DiscoverPace(),
  preferences: Record<string, unknown> | null = null,
) {
  let clock = NOW;
  const paths: string[] = [];
  const sentAt: number[] = [];
  const replaced: [FeedResult, ReplaceFeedOptions | undefined][] = [];
  const stored = new Map((Array.isArray(given) ? given : [given]).map((list) => [list.id, { ...list }]));
  const repo = {
    replaceFeed: (feed: FeedResult, _now: Date, options?: ReplaceFeedOptions) => {
      replaced.push([feed, options]);
      return Promise.resolve();
    },
    entries: () => Promise.resolve([]),
  };
  const lists = {
    find: (id: string) => Promise.resolve(stored.get(id) ?? null),
    markFetched: (id: string, pages: number, hasMore: boolean) => {
      Object.assign(stored.get(id)!, { pages, hasMore, fetchedAt: new Date(clock) });
      return Promise.resolve();
    },
  };
  const items = { prepare: () => Promise.resolve({ toItem: () => ({}), cards: [] }) };
  const onDemand = new DiscoverOnDemandService(pace);
  onDemand.fetchDeps = {
    now: () => clock,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    fetch: (url) => {
      const path = url.replace('https://www.goodreads.com', '');
      paths.push(path);
      sentAt.push(clock);
      const page = answer(path);
      const res = new Response(page.body, { status: page.status });
      Object.defineProperty(res, 'url', { value: url });
      return Promise.resolve(res);
    },
  };
  const service = new DiscoverListsService(
    repo as unknown as DiscoverRepository,
    lists as unknown as DiscoverListsRepository,
    onDemand,
    items as unknown as DiscoverItemsService,
    new DiscoverPageCache(),
    { preferences: () => Promise.resolve(preferences) } as unknown as DiscoverUserRepository,
  );
  service.now = () => clock;
  return {
    service,
    paths,
    sentAt,
    replaced,
    stored: stored.get(Array.isArray(given) ? given[0].id : given.id)!,
    advance: (ms: number) => (clock += ms),
  };
}

const list = storedList('1', { fantasy: 1 });
list.path = '/list/show/1.Best_Books_Ever';

describe('DiscoverListsService', () => {
  it('reads the first page on demand the first time a list is opened, then serves it stored for a week', async () => {
    const { service, paths, replaced, stored, advance } = setup(list);
    const page = await service.page(user(1), '1');
    expect(paths).toEqual(['/list/show/1.Best_Books_Ever']);
    expect(replaced[0][1]).toEqual({});
    expect(replaced[0][0]).toMatchObject({ feedKey: 'gr:list:1', shelf: 'list' });
    expect(page).toMatchObject({ pages: 1, hasMore: true });
    expect(stored.pages).toBe(1);
    advance(6 * DAY);
    await service.page(user(1), '1');
    expect(paths).toHaveLength(1);
    advance(2 * DAY);
    await service.page(user(1), '1');
    expect(paths).toHaveLength(2);
  });

  it('loads the next 100 books on asking, keeping the first page, spaced like every other Goodreads request', async () => {
    const { service, paths, replaced, sentAt } = setup(list);
    await service.page(user(1), '1');
    await service.more(user(1), '1');
    expect(paths).toEqual(['/list/show/1.Best_Books_Ever', '/list/show/1.Best_Books_Ever?page=2']);
    expect(replaced[1][1]).toEqual({ fromRank: 101 });
    expect(sentAt[1] - sentAt[0]).toBeGreaterThanOrEqual(6_000);
  });

  it('shows a book once, at its best place, when its rank moved between two pages read at different times', async () => {
    const { service } = setup({ ...list, pages: 2, hasMore: true, fetchedAt: new Date(NOW) });
    const moved = discoverEntry({ id: 7, goodreadsId: '7' }, { feedKey: 'gr:list:1', shelf: 'list', rank: 99 });
    const entries = [discoverEntry({ id: 6, goodreadsId: '6' }, { feedKey: 'gr:list:1', shelf: 'list', rank: 98 }), moved, { ...moved, rank: 101 }];
    Object.assign(service, {
      repo: { entries: () => Promise.resolve(entries) },
      items: {
        prepare: () =>
          Promise.resolve({ toItem: (pick: { item: { id: number }; rank: number }) => ({ id: pick.item.id, rank: pick.rank }), cards: [] }),
      },
    });
    const page = await service.page(user(1), '1');
    expect(page.items).toEqual([
      { id: 6, rank: 1 },
      { id: 7, rank: 2 },
    ]);
  });

  it('offers no page past the fifth, and none once Goodreads has no next page', async () => {
    const { service, paths, stored } = setup({ ...list, pages: 1, fetchedAt: new Date(NOW), hasMore: true });
    for (let n = 0; n < 6; n += 1) await service.more(user(1), '1');
    expect(paths).toEqual([2, 3, 4, 5].map((page) => `/list/show/1.Best_Books_Ever?page=${page}`));
    expect(stored).toMatchObject({ pages: 5, hasMore: false });
  });

  it('refuses the seventh on-demand page of one user in ten minutes without asking Goodreads, and says when to retry', async () => {
    const lists = Array.from({ length: 8 }, (_, n) => ({ ...storedList(String(n + 10), { fantasy: n + 1 }), path: `/list/show/${n + 10}.L` }));
    const { service, paths } = setup(lists);
    for (let n = 0; n < 6; n += 1) await service.page(user(1), String(n + 10));
    const refused = await service.page(user(1), '16').catch((err: unknown) => err);
    expect(paths).toHaveLength(6);
    expect(refused).toBeInstanceOf(DiscoverUserLimitError);
    expect((refused as DiscoverUserLimitError).getStatus()).toBe(429);
    expect((refused as DiscoverUserLimitError).retryAfterSeconds).toBeGreaterThan(0);
    await service.page(user(2), '17');
    expect(paths).toHaveLength(7);
  });

  it('counts page reads for everyone in a sliding hour: the 41st waits until the oldest read is an hour old', async () => {
    const lists = Array.from({ length: 45 }, (_, n) => ({ ...storedList(String(n + 100), { fantasy: n + 1 }), path: `/list/show/${n + 100}.L` }));
    const { service, paths, advance } = setup(lists);
    for (let n = 0; n < 40; n += 1) await service.page(user(1 + Math.floor(n / 6)), String(n + 100));
    expect(paths).toHaveLength(40);
    await expect(service.page(user(50), '140')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(paths).toHaveLength(40);
    advance(60 * 60 * 1000 - 39 * 6_000 + 1);
    await service.page(user(50), '140');
    expect(paths).toHaveLength(41);
  });

  it("a challenge met on demand also stops the nightly pass's Goodreads part, through the shared pace", async () => {
    const pace = new DiscoverPace();
    const { service } = setup({ ...list, pages: 0 }, () => ({ status: 202, body: '' }), pace);
    await expect(service.page(user(1), '1')).rejects.toBeInstanceOf(ServiceUnavailableException);
    const nightly = refreshSetup({ feeds: quietNight, pace });
    const status = await nightly.service.run(false);
    expect(nightly.paths.filter((path) => path.startsWith('/'))).toEqual([]);
    expect(status.stopReason).toContain('paused');
  });

  it('opens only lists a genre catalogue showed', async () => {
    const { service, paths } = setup(list);
    await expect(service.page(user(1), '999')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.page(user(1), '../evil')).rejects.toBeInstanceOf(NotFoundException);
    expect(paths).toEqual([]);
  });

  it('pauses every on-demand read after a bot challenge, and keeps showing what is stored', async () => {
    const { service, paths, advance } = setup({ ...list, pages: 1, fetchedAt: new Date(NOW - 8 * DAY), hasMore: true }, () => ({
      status: 202,
      body: '',
    }));
    const page = await service.page(user(1), '1');
    expect(page.pages).toBe(1);
    await expect(service.more(user(2), '1')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(paths).toHaveLength(1);
    advance(7 * 60 * 60 * 1000);
    await service.more(user(2), '1').catch(() => undefined);
    expect(paths).toHaveLength(2);
  });
});
