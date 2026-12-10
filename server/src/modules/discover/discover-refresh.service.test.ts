import { readFileSync } from 'fs';
import { join } from 'path';

import { describe, expect, it, vi } from 'vitest';

import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { DISCOVER_POLITENESS, JURIED_PRIZES, TRENDING_GENRES } from './discover.config';
import type { FeedResult } from './discover-feeds';
import { DiscoverRefreshService } from './discover-refresh.service';
import type { DiscoverRepository, StoredDiscoverFeed } from './discover.repository';

const fixture = (name: string) => readFileSync(join(__dirname, 'test-fixtures', name), 'utf8');
const NOW = Date.parse('2026-12-10T03:30:00Z');
const DAY = 24 * 60 * 60 * 1000;

const PAGES: Record<string, string> = {
  '/choiceawards/best-books-2026': fixture('choice-index-2026.html'),
  '/choiceawards/best-books-2025': fixture('choice-index-2025.html'),
  '/award/show/13-booker-prize': fixture('award-booker.html'),
  '/award/show/1162-prix-goncourt': fixture('award-goncourt.html'),
  '/award/show/23-nebula-award': fixture('award-nebula.html'),
  '/award/show/34922-international-booker-prize': fixture('award-international-booker.html'),
  '/award/show/862-prix-femina': fixture('award-femina.html'),
  '/award/show/2988-prix-renaudot': fixture('award-renaudot.html'),
};

function pageFor(path: string): { status: number; body: string } {
  if (path.startsWith('/genres/most_read/')) return { status: 200, body: fixture('genre-most-read-fiction.html') };
  if (path.startsWith('/choiceawards/readers-favorite-')) return { status: 200, body: fixture('choice-fantasy-2026.html') };
  const body = PAGES[path.split('?')[0]];
  return body ? { status: 200, body } : { status: 404, body: '' };
}

function setup(
  options: {
    feeds?: Partial<StoredDiscoverFeed>[];
    override?: (path: string, call: number) => { status: number; body: string } | Error | null;
  } = {},
) {
  let clock = NOW;
  const paths: string[] = [];
  const replaced: FeedResult[] = [];
  const failed: [string, string][] = [];
  const feeds = (options.feeds ?? []).map((feed) => ({ lastAttemptAt: null, lastSuccessAt: null, lastError: null, itemCount: 0, ...feed }));
  const repo = {
    replaceFeed: vi.fn((feed: FeedResult) => {
      replaced.push(feed);
      return Promise.resolve();
    }),
    markFeedFailed: vi.fn((key: string, error: string) => {
      failed.push([key, error]);
      return Promise.resolve();
    }),
    markFeedOk: vi.fn(() => Promise.resolve()),
    listFeeds: vi.fn(() => Promise.resolve(feeds)),
    deleteFeeds: vi.fn(() => Promise.resolve()),
    deleteOrphanItems: vi.fn(() => Promise.resolve(0)),
  };
  const service = new DiscoverRefreshService(repo as unknown as DiscoverRepository);
  service.fetchDeps = {
    now: () => clock,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    fetch: (url) => {
      const path = url.replace('https://www.goodreads.com', '');
      paths.push(path);
      const answer = options.override?.(path, paths.length) ?? pageFor(path);
      if (answer instanceof Error) return Promise.reject(answer);
      const res = new Response(answer.body, { status: answer.status });
      Object.defineProperty(res, 'url', { value: url });
      return Promise.resolve(res);
    },
  };
  return { service, repo, paths, replaced, failed };
}

/** The feeds as a full award pass that started at `passAt` left them, with `failing` prizes failed in it. */
function awardPass(passAt: number, failing: readonly string[] = []): Partial<StoredDiscoverFeed>[] {
  const at = new Date(passAt + 60_000);
  return [
    { feedKey: 'gr:choice:2026', lastAttemptAt: new Date(passAt), lastSuccessAt: new Date(passAt) },
    ...JURIED_PRIZES.map((prize) =>
      failing.includes(prize.key)
        ? { feedKey: `gr:award:${prize.key}`, lastAttemptAt: at, lastSuccessAt: null, lastError: 'HTTP 410 on /award' }
        : { feedKey: `gr:award:${prize.key}`, lastAttemptAt: at, lastSuccessAt: at },
    ),
  ];
}

const freshAwards = awardPass(NOW - DAY);
const trendingPaths = TRENDING_GENRES.map((genre) => `/genres/most_read/${genre.slug}`);

describe('DiscoverRefreshService', () => {
  it('refreshes only the trending feeds while the award feeds are recent', async () => {
    const { service, paths, replaced } = setup({ feeds: freshAwards });
    const status = await service.run(false);
    expect(paths).toEqual(trendingPaths);
    expect(replaced.map((feed) => feed.feedKey)).toEqual(TRENDING_GENRES.map((genre) => `gr:most_read:${genre.slug}`));
    expect(status).toMatchObject({ running: false, requests: TRENDING_GENRES.length, feedsOk: TRENDING_GENRES.length, stopReason: null });
  });

  it('runs the award feeds when asked for a full pass, juried winners in the window only', async () => {
    const { service, replaced, paths } = setup({ feeds: freshAwards });
    await service.run(true);
    const booker = replaced.find((feed) => feed.feedKey === 'gr:award:booker')!;
    expect(booker).toMatchObject({ shelf: 'award', language: 'en' });
    expect(booker.entries.map((entry) => entry.award?.year)).toEqual([2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2019, 2018, 2017]);
    expect(paths.filter((path) => path.startsWith('/award/show/13-'))).toHaveLength(1);
    expect(booker.entries[0]).toMatchObject({ tab: 'literary-fiction', rank: 1, award: { name: 'Booker Prize', year: 2026, role: 'winner' } });
    const goncourt = replaced.find((feed) => feed.feedKey === 'gr:award:goncourt')!;
    expect(goncourt.language).toBe('fr');
    const choice = replaced.find((feed) => feed.feedKey === 'gr:choice:2026:fantasy')!;
    expect(choice.entries.filter((entry) => entry.award?.role === 'winner')).toHaveLength(1);
    expect(choice.entries.some((entry) => entry.award?.role === 'nominee')).toBe(true);
    expect(replaced.some((feed) => feed.feedKey === 'gr:choice:2025:fiction')).toBe(true);
  });

  it('runs the full award pass on its own once the last one is a week old', async () => {
    const { service, paths } = setup({ feeds: awardPass(NOW - 7 * DAY + 3 * 60_000) });
    await service.run(false);
    expect(paths).toContain('/choiceawards/best-books-2026');
    expect(paths).toContain('/award/show/13-booker-prize');
  });

  const HOUR = 60 * 60 * 1000;
  it.each([
    ['nightly', 1, 3 * 60_000, true],
    ['nightly', 2, 3 * 60_000, true],
    ['nightly', 3, 3 * 60_000, true],
    ['nightly', 4, 3 * 60_000, false],
    ['nightly', 6, 3 * 60_000, false],
    ['16:00 manual', 0, -11.5 * HOUR, true],
    ['16:00 manual', 1, -11.5 * HOUR, true],
    ['16:00 manual', 2, -11.5 * HOUR, true],
    ['16:00 manual', 3, -11.5 * HOUR, false],
    ['01:30 manual', 0, -2 * HOUR, false],
  ])('after a %s pass and %i more days, retries only the prize that keeps failing, three nights at most', async (_, days, offset, retried) => {
    const { service, paths } = setup({ feeds: awardPass(NOW - days * DAY + offset, ['pulitzer']) });
    await service.run(false);
    expect(paths).toEqual([...trendingPaths, ...(retried ? ['/award/show/16-pulitzer-prize'] : [])]);
  });

  it('dates a full pass that found no Choice index, so the next nights do not redo it', async () => {
    const { service, failed } = setup({ override: (path) => (path.startsWith('/choiceawards/best-books-') ? { status: 404, body: '' } : null) });
    await service.run(true);
    expect(failed).toContainEqual(['gr:choice:2026', 'no Choice Awards index found']);
  });

  it('retries alone a prize the weekly pass did not reach', async () => {
    const feeds = awardPass(NOW - DAY).map((feed) =>
      feed.feedKey === 'gr:award:booker' ? { ...feed, lastAttemptAt: new Date(NOW - 8 * DAY), lastSuccessAt: new Date(NOW - 8 * DAY) } : feed,
    );
    const { service, paths } = setup({ feeds });
    await service.run(false);
    expect(paths).toEqual([...trendingPaths, '/award/show/13-booker-prize']);
  });

  it('keeps yesterday rows of a feed that fails, and goes on with the others', async () => {
    const { service, failed, replaced } = setup({
      feeds: freshAwards,
      override: (path) => (path === '/genres/most_read/fantasy' ? { status: 410, body: '' } : null),
    });
    await service.run(false);
    expect(failed).toEqual([['gr:most_read:fantasy', 'HTTP 410 on /genres/most_read/fantasy']]);
    expect(replaced.map((feed) => feed.feedKey)).not.toContain('gr:most_read:fantasy');
    expect(replaced).toHaveLength(TRENDING_GENRES.length - 1);
  });

  it('keeps the stored rows when a page parses into too few books', async () => {
    const thin = '<div class="coverWrapper" id="bookCover1_42"><a href="/book/show/42-x"><img alt="Only One" src="x._SY75_.jpg"></a></div>';
    const { service, failed } = setup({ feeds: freshAwards, override: (path) => (path.endsWith('/horror') ? { status: 200, body: thin } : null) });
    await service.run(false);
    expect(failed).toEqual([['gr:most_read:horror', 'only 1 books parsed']]);
  });

  it('stops the whole pass on a challenge served as a 200 page that parses to nothing', async () => {
    const { service, paths, failed } = setup({ override: () => ({ status: 200, body: '<html><form id="captcha-form"></form></html>' }) });
    const status = await service.run(true);
    expect(paths).toHaveLength(1);
    expect(failed).toEqual([[`gr:most_read:${TRENDING_GENRES[0].slug}`, `bot challenge on /genres/most_read/${TRENDING_GENRES[0].slug}`]]);
    expect(status.stopReason).toContain('bot challenge');
  });

  it('reads a full real award page that mentions a captcha, keeping the main prize only', async () => {
    const renaudot = '/award/show/2988-prix-renaudot';
    const { service, replaced } = setup({
      feeds: freshAwards,
      override: (path) => (path === renaudot ? { status: 200, body: `${PAGES[renaudot]}<script>var captcha = null;</script>` } : null),
    });
    const status = await service.run(true);
    expect(status.stopReason).toBeNull();
    const feed = replaced.find((result) => result.feedKey === 'gr:award:renaudot')!;
    expect(feed.language).toBe('fr');
    expect(feed.entries.map((entry) => [entry.award?.year, entry.book.title])).toEqual([
      [2024, 'Jacaranda'],
      [2023, 'Les Insolents'],
      [2022, 'Performance'],
      [2021, 'Premier sang'],
      [2020, 'Histoire du fils'],
      [2019, 'La Panthère des neiges'],
      [2018, 'Le Sillon'],
    ]);
  });

  it('stops the whole pass on a bot challenge, without retrying or touching the feeds after it', async () => {
    const { service, paths, failed, repo } = setup({ override: (_, call) => (call === 3 ? { status: 202, body: '' } : null) });
    const status = await service.run(true);
    expect(paths).toHaveLength(3);
    expect(failed).toEqual([[`gr:most_read:${TRENDING_GENRES[2].slug}`, `bot challenge on /genres/most_read/${TRENDING_GENRES[2].slug}`]]);
    expect(status.stopReason).toContain('bot challenge');
    expect(repo.replaceFeed).toHaveBeenCalledTimes(2);
    expect(repo.deleteOrphanItems).toHaveBeenCalled();
  });

  it('stops the whole pass when Goodreads keeps throttling through the retries', async () => {
    const { service, paths, failed, repo } = setup({ override: () => new ProviderThrottleError(30) });
    const status = await service.run(true);
    expect(paths).toEqual(Array(3).fill(`/genres/most_read/${TRENDING_GENRES[0].slug}`));
    expect(failed).toEqual([[`gr:most_read:${TRENDING_GENRES[0].slug}`, `throttled on /genres/most_read/${TRENDING_GENRES[0].slug} (HTTP 429)`]]);
    expect(status).toMatchObject({ requests: 3, feedsOk: 0, feedsFailed: 1, stopReason: expect.stringContaining('throttled') });
    expect(repo.replaceFeed).not.toHaveBeenCalled();
  });

  it('stops at the request cap', async () => {
    const { service, paths, repo } = setup();
    service.politeness = { ...DISCOVER_POLITENESS, maxRequestsPerRun: 4 };
    const status = await service.run(true);
    expect(paths).toHaveLength(4);
    expect(status).toMatchObject({ requests: 4, stopReason: 'request cap of 4 reached' });
    expect(repo.replaceFeed).toHaveBeenCalledTimes(4);
  });

  it('drops the feeds of Choice years no longer kept, once the kept years are known', async () => {
    const { service, repo } = setup({
      feeds: [{ feedKey: 'gr:choice:2024:fantasy' }, { feedKey: 'gr:choice:2026:fantasy' }, { feedKey: 'gr:award:booker' }],
    });
    await service.run(true);
    expect(repo.deleteFeeds).toHaveBeenCalledWith(['gr:choice:2024:fantasy']);
  });

  it('stays running until the orphan cleanup is done, and stops running even if it fails', async () => {
    const { service, repo } = setup({ feeds: freshAwards });
    const seen: boolean[] = [];
    repo.deleteOrphanItems.mockImplementationOnce(() => {
      seen.push(service.status().running);
      return Promise.resolve(0);
    });
    await service.run(false);
    expect(seen).toEqual([true]);
    expect(service.status().running).toBe(false);
    repo.deleteOrphanItems.mockRejectedValueOnce(new Error('db gone'));
    await expect(service.run(false)).rejects.toThrow('db gone');
    expect(service.status()).toMatchObject({ running: false, finishedAt: expect.any(String) });
  });

  it('runs once at a time', async () => {
    const { service, paths } = setup({ feeds: freshAwards });
    const first = service.start(false);
    const second = service.start(true);
    expect(first.running).toBe(true);
    expect(second.running).toBe(true);
    await vi.waitFor(() => expect(service.status().running).toBe(false));
    expect(paths).toHaveLength(TRENDING_GENRES.length);
  });
});
