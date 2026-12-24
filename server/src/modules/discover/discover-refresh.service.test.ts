import { describe, expect, it, vi } from 'vitest';
import { CronTime } from 'cron';

import { SYSTEM_TIME_ZONE } from '../../common/utils/timezone.utils';

import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { DISCOVER_POLITENESS, TRENDING_GENRES } from './discover.config';
import { DISCOVER_NIGHTLY_CRON } from './discover-sources.config';
import { APPLE_CHARTS, appleFeedKey } from './discover-apple.config';
import {
  awardPass,
  chartPaths,
  DAY,
  nightlyFeeds,
  nightlyPaths,
  NOW,
  PAGES,
  periodicPass,
  quietNight,
  readerPass,
  setup,
  storedList,
} from './discover-refresh.test-helpers';

const HOUR = 60 * 60 * 1000;
const firstChart = 'gr:chart:all:week';

function nextNightlyStart(from: number): number {
  return new CronTime(DISCOVER_NIGHTLY_CRON, SYSTEM_TIME_ZONE).getNextDateFrom(new Date(from)).toMillis();
}

describe('DiscoverRefreshService', () => {
  it('reads only the nightly pages while awards and the twice-weekly pages are recent, charts first', async () => {
    const { service, paths, replaced } = setup({ feeds: quietNight });
    const status = await service.run(false);
    expect(paths).toEqual(nightlyPaths);
    expect(replaced.map((feed) => feed.feedKey)).toEqual([
      'gr:chart:all:week',
      'gr:chart:all:month',
      'gr:chart:all:year',
      'gr:chart:fr:week',
      'gr:chart:fr:month',
      'gr:chart:fr:year',
      ...APPLE_CHARTS.map((chart) => appleFeedKey(chart.tab)),
      ...TRENDING_GENRES.map((genre) => `gr:most_read:${genre.slug}`),
      'gr:dated:month',
      'gr:dated:year',
    ]);
    expect(status).toMatchObject({ running: false, requests: nightlyPaths.length, feedsOk: nightlyFeeds, stopReason: null });
  });

  it("keeps tonight's ranking of the charts and weekly genre pages, under tonight's date", async () => {
    const { service, replaceOptions } = setup({ feeds: quietNight });
    await service.run(false);
    const dated = replaceOptions.filter(([, options]) => options?.snapshotDate === '2026-12-10').map(([key]) => key);
    expect(dated).toEqual([...replaceOptions.slice(0, 16 + APPLE_CHARTS.length).map(([key]) => key)]);
    expect(dated).not.toContain('gr:dated:month');
  });

  it('files France in the French filter without claiming a request language, and the rest in English', async () => {
    const { service, replaced } = setup({ feeds: quietNight });
    await service.run(false);
    expect(replaced.find((feed) => feed.feedKey === 'gr:chart:fr:week')).toMatchObject({
      shelf: 'chart',
      language: null,
      filterLanguage: 'fr',
      snapshot: true,
    });
    expect(replaced.find((feed) => feed.feedKey === firstChart)).toMatchObject({ language: 'en', filterLanguage: 'en' });
    expect(replaced.find((feed) => feed.feedKey === firstChart)!.entries[0]).toMatchObject({ tab: 'all', rank: 1, votes: 29764 });
  });

  it("reads each genre's five best placed lists every night, a list two genres share only once", async () => {
    const lists = [
      storedList('1', { fantasy: 1, 'science-fiction': 1 }),
      ...['2', '3', '4', '5', '6'].map((id, index) => storedList(id, { fantasy: index + 2 })),
    ];
    const { service, paths } = setup({ feeds: quietNight, lists });
    await service.run(false);
    expect(paths.slice(nightlyPaths.length)).toEqual([
      '/list/show/1.Some_List',
      '/list/show/2.Some_List',
      '/list/show/3.Some_List',
      '/list/show/4.Some_List',
      '/list/show/5.Some_List',
    ]);
  });

  it('reads the twice-weekly pages on the third night, catalogues before the lists they rank', async () => {
    const { service, paths } = setup({ feeds: [...awardPass(NOW - DAY), ...periodicPass(NOW - 3 * DAY)] });
    await service.run(false);
    const rest = paths.slice(nightlyPaths.length);
    expect(rest.slice(0, 9).every((path) => path.startsWith('/list/tag/'))).toBe(true);
    expect(rest.filter((path) => path.startsWith('/genres/new_releases/'))).toHaveLength(9);
    expect(rest.filter((path) => path.startsWith('/shelf/show/'))).toHaveLength(9);
    expect(rest.filter((path) => path.startsWith('/list/show/'))).toHaveLength(45);
    expect(rest.findIndex((path) => path.startsWith('/list/show/'))).toBeGreaterThan(rest.findLastIndex((path) => path.startsWith('/list/tag/')));
  });

  it('never stacks the twice-weekly pages on the full award pass: they wait a night', async () => {
    const { service, paths } = setup({ feeds: awardPass(NOW - 7 * DAY + 3 * 60_000) });
    await service.run(false);
    expect(paths).toContain('/choiceawards/best-books-2026');
    expect(paths.some((path) => path.startsWith('/list/tag/') || path.startsWith('/shelf/show/'))).toBe(false);
  });

  it('runs the award feeds when asked for a full pass, juried winners in the window only', async () => {
    const { service, replaced, paths } = setup({ feeds: quietNight });
    await service.run(true);
    const booker = replaced.find((feed) => feed.feedKey === 'gr:award:booker')!;
    expect(booker).toMatchObject({ shelf: 'award', language: 'en' });
    expect(booker.entries.map((entry) => entry.award?.year)).toEqual([2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2019, 2018, 2017]);
    expect(paths.filter((path) => path.startsWith('/award/show/13-'))).toHaveLength(1);
    expect(replaced.find((feed) => feed.feedKey === 'gr:award:goncourt')!.language).toBe('fr');
    const choice = replaced.find((feed) => feed.feedKey === 'gr:choice:2026:fantasy')!;
    expect(choice.entries.filter((entry) => entry.award?.role === 'winner')).toHaveLength(1);
    expect(replaced.some((feed) => feed.feedKey === 'gr:choice:2025:fiction')).toBe(true);
    expect(paths.some((path) => path.startsWith('/list/tag/'))).toBe(true);
  });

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
    const { service, paths } = setup({
      feeds: [...awardPass(NOW - days * DAY + offset, ['pulitzer']), ...periodicPass(NOW - DAY), ...readerPass(NOW - DAY)],
    });
    await service.run(false);
    expect(paths).toEqual([...nightlyPaths, ...(retried ? ['/award/show/16-pulitzer-prize'] : [])]);
  });

  it('dates a full pass that found no Choice index, so the next nights do not redo it', async () => {
    const { service, failed } = setup({ override: (path) => (path.startsWith('/choiceawards/best-books-') ? { status: 404, body: '' } : null) });
    await service.run(true);
    expect(failed).toContainEqual(['gr:choice:2026', 'no Choice Awards index found']);
  });

  it('retries alone a prize the weekly pass did not reach', async () => {
    const feeds = quietNight.map((feed) =>
      feed.feedKey === 'gr:award:booker' ? { ...feed, lastAttemptAt: new Date(NOW - 8 * DAY), lastSuccessAt: new Date(NOW - 8 * DAY) } : feed,
    );
    const { service, paths } = setup({ feeds });
    await service.run(false);
    expect(paths).toEqual([...nightlyPaths, '/award/show/13-booker-prize']);
  });

  it('keeps yesterday rows of a feed that fails, and goes on with the others', async () => {
    const { service, failed, replaced } = setup({
      feeds: quietNight,
      override: (path) => (path === '/genres/most_read/fantasy' ? { status: 410, body: '' } : null),
    });
    await service.run(false);
    expect(failed).toEqual([['gr:most_read:fantasy', 'HTTP 410 on /genres/most_read/fantasy']]);
    expect(replaced.map((feed) => feed.feedKey)).not.toContain('gr:most_read:fantasy');
    expect(replaced).toHaveLength(nightlyFeeds - 1);
  });

  it('keeps the stored rows when a page parses into too few books', async () => {
    const thin = '<div class="coverWrapper" id="bookCover1_42"><a href="/book/show/42-x"><img alt="Only One" src="x._SY75_.jpg"></a></div>';
    const { service, failed } = setup({ feeds: quietNight, override: (path) => (path.endsWith('/horror') ? { status: 200, body: thin } : null) });
    await service.run(false);
    expect(failed).toEqual([['gr:most_read:horror', 'only 1 books parsed']]);
  });

  it('stops the whole pass on a challenge served as a 200 page that parses to nothing', async () => {
    const { service, paths, failed } = setup({ override: () => ({ status: 200, body: '<html><form id="captcha-form"></form></html>' }) });
    const status = await service.run(true);
    expect(paths).toHaveLength(1);
    expect(failed).toEqual([[firstChart, `bot challenge on ${chartPaths[0]}`]]);
    expect(status.stopReason).toContain('bot challenge');
  });

  it('reads a full real award page that mentions a captcha, keeping the main prize only', async () => {
    const renaudot = '/award/show/2988-prix-renaudot';
    const { service, replaced } = setup({
      feeds: quietNight,
      override: (path) => (path === renaudot ? { status: 200, body: `${PAGES[renaudot]}<script>var captcha = null;</script>` } : null),
    });
    const status = await service.run(true);
    expect(status.stopReason).toBeNull();
    const feed = replaced.find((result) => result.feedKey === 'gr:award:renaudot')!;
    expect(feed.language).toBe('fr');
    expect(feed.entries.map((entry) => entry.award?.year)).toEqual([2024, 2023, 2022, 2021, 2020, 2019, 2018]);
  });

  it('stops the whole pass on a bot challenge, without retrying or touching the feeds after it', async () => {
    const { service, paths, failed, calls } = setup({ override: (_, call) => (call === 3 ? { status: 202, body: '' } : null) });
    const status = await service.run(true);
    expect(paths).toHaveLength(3);
    expect(failed).toEqual([['gr:chart:all:year', `bot challenge on ${chartPaths[2]}`]]);
    expect(status.stopReason).toContain('bot challenge');
    expect(calls.replaceFeed).toBe(2);
    expect(calls.deleteOrphanItems).toBe(1);
    expect(calls.prune).toBe(1);
  });

  it('stops the whole pass when Goodreads keeps throttling through the retries', async () => {
    const { service, paths, failed, calls } = setup({ override: () => new ProviderThrottleError(30) });
    const status = await service.run(true);
    expect(paths).toEqual(Array(3).fill(chartPaths[0]));
    expect(failed).toEqual([[firstChart, `throttled on ${chartPaths[0]} (HTTP 429)`]]);
    expect(status).toMatchObject({ requests: 3, feedsOk: 0, feedsFailed: 1, stopReason: expect.stringContaining('throttled') });
    expect(calls.replaceFeed).toBe(0);
  });

  it('pauses all of Goodreads for six hours after a challenge, and a paused night sends nothing', async () => {
    const { service, pace } = setup({ override: (_, call) => (call === 2 ? { status: 202, body: '' } : null) });
    await service.run(false);
    expect(pace.pausedUntil).toBe(NOW + 6_000 + 6 * HOUR);
    const next = setup({ feeds: quietNight, pace });
    const status = await next.service.run(true);
    expect(next.paths).toEqual([]);
    expect(status).toMatchObject({ requests: 0, stopReason: expect.stringContaining('paused') });
    expect(next.failed).toEqual([]);
  });

  it('records each pass as a run: started, reported, and ended completed with its counts', async () => {
    const { service, runs } = setup({ feeds: quietNight });
    const status = await service.run(false, 7);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ kind: 'nightly', requestedBy: 7 });
    expect(runs[0]!.reports).toBeGreaterThan(0);
    expect(runs[0]!.ended).toEqual({
      status: 'completed',
      counts: { requests: status.requests, feedsOk: status.feedsOk, feedsFailed: status.feedsFailed },
      failure: null,
    });
  });

  it('ends a pass a bot challenge stopped as failed, with the code the Jobs page words', async () => {
    const { service, runs } = setup({ override: (_, call) => (call === 2 ? { status: 202, body: '' } : null) });
    await service.run(true);
    expect(runs[0]).toMatchObject({ kind: 'full', requestedBy: null });
    expect(runs[0]!.ended).toMatchObject({ status: 'failed', failure: { code: 'challenge' } });
  });

  it('ends a crashed pass as failed and says so, never as a finished refresh', async () => {
    const { service, runs, repo } = setup({ feeds: quietNight });
    repo.listFeeds = () => Promise.reject(new Error('database gone'));
    const status = await service.run(false);
    expect(status).toMatchObject({ running: false, stopReason: expect.stringContaining('database gone') });
    expect(runs[0]!.ended).toMatchObject({ status: 'failed', failure: { code: 'crashed', error: 'database gone' } });
  });

  it('runs the slow pass as its own run, and never alongside another pass', async () => {
    const { service, runs, paths } = setup({ sources: { disabled: [] }, feeds: quietNight });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const listFeeds = service['repo'].listFeeds.bind(service['repo']);
    service['repo'].listFeeds = async () => {
      await held;
      return listFeeds();
    };
    const nightly = service.run(false);
    await service.slowPass();
    expect(runs.map((run) => run.kind)).toEqual(['nightly']);
    release();
    await nightly;
    paths.length = 0;
    await service.slowPass();
    expect(runs.map((run) => run.kind)).toEqual(['nightly', 'slow']);
    expect(runs[1]!.ended).toMatchObject({ status: 'completed' });
  }, 60_000);

  it('keeps a bot challenge in the book checks to the checks: the pass stands, Goodreads is not paused, the next night checks again', async () => {
    const checks = (path: string) => path.startsWith('/book/show/');
    const pairs = [{ itemKey: 'gr:1', libraryKey: 'gr:2' }];
    const first = setup({ feeds: quietNight, pairs, override: (path) => (checks(path) ? { status: 202, body: '' } : null) });

    const status = await first.service.run(false);

    expect(first.paths.filter(checks)).toHaveLength(1);
    expect(status.stopReason).toBeNull();
    expect(first.pace.pausedUntil).toBe(0);
    const stop = first.stored.get('stop:checks') as { until: string; reason: string };
    expect(Date.parse(stop.until)).toBeGreaterThan(first.clock());
    expect(Date.parse(stop.until)).toBeLessThanOrEqual(nextNightlyStart(NOW));
    expect(stop.reason).toMatch(/bot challenge on \/book\/show\/1/);

    first.paths.length = 0;
    await first.service.run(false);
    expect(first.paths.filter(checks)).toEqual([]);

    // The next night, the same clock a day on: the checks ask again.
    const base = first.service.fetchDeps;
    const shift = nextNightlyStart(NOW) - first.clock();
    first.service.fetchDeps = { ...base, now: () => base.now() + shift };
    first.paths.length = 0;
    await first.service.run(false);
    expect(first.paths.filter(checks)).toHaveLength(1);
  });

  it('ends a stop from a daytime refresh before the next nightly checks', async () => {
    const checks = (path: string) => path.startsWith('/book/show/');
    const t = setup({
      feeds: quietNight,
      pairs: [{ itemKey: 'gr:1', libraryKey: 'gr:2' }],
      override: (path) => (checks(path) ? { status: 202, body: '' } : null),
    });
    const base = t.service.fetchDeps;
    t.service.fetchDeps = { ...base, now: () => base.now() + 10 * HOUR };

    await t.service.run(false);

    const stop = t.stored.get('stop:checks') as { until: string };
    expect(Date.parse(stop.until)).toBeLessThanOrEqual(nextNightlyStart(NOW + 10 * HOUR));
  });

  it('skips a book a check cannot read and goes on: no stop, the pass ends as usual', async () => {
    const pairs = [{ itemKey: 'gr:1', libraryKey: 'gr:2' }];
    const t = setup({ feeds: quietNight, pairs, override: (path) => (path === '/book/show/1' ? { status: 400, body: '' } : null) });

    const status = await t.service.run(false);

    expect(status.stopReason).toBeNull();
    expect(t.paths).toContain('/book/show/2');
    expect(t.stored.get('stop:checks')).toBeUndefined();
    expect(t.calls.prune).toBe(1);
  });

  it('writes no stop when the checks meet a pause set elsewhere', async () => {
    const pairs = [{ itemKey: 'gr:1', libraryKey: 'gr:2' }];
    let pausedAt = 0;
    const t = setup({
      feeds: quietNight,
      pairs,
      override: (path) => {
        if (path === '/book/show/1') {
          pausedAt = t.clock() + HOUR;
          t.pace.pause(pausedAt);
        }
        return null;
      },
    });

    const status = await t.service.run(false);

    expect(status.stopReason).toBeNull();
    expect(t.stored.get('stop:checks')).toBeUndefined();
    expect(t.pace.pausedUntil).toBe(pausedAt);
  });

  it('drops the cached tab pages when a run ends', async () => {
    const { service, cache } = setup({ feeds: quietNight });
    await cache.get('all|x|', () =>
      Promise.resolve({ entries: [], items: new Map(), history: { previous: new Map(), standings: new Map() }, lists: [] }),
    );
    expect(cache.size).toBe(1);
    await service.run(false);
    expect(cache.size).toBe(0);
  });

  it('stops at the request cap', async () => {
    const { service, paths, calls } = setup();
    service.politeness = { ...DISCOVER_POLITENESS, maxRequestsPerRun: 4 };
    const status = await service.run(true);
    expect(paths).toHaveLength(4);
    expect(status).toMatchObject({ requests: 4, stopReason: 'request cap of 4 reached' });
    expect(calls.replaceFeed).toBe(4);
  });

  it('drops the feeds of Choice years no longer kept, once the kept years are known', async () => {
    const { service, calls } = setup({
      feeds: [{ feedKey: 'gr:choice:2024:fantasy' }, { feedKey: 'gr:choice:2026:fantasy' }, { feedKey: 'gr:award:booker' }],
    });
    await service.run(true);
    expect(calls.deleteFeeds).toContainEqual(['gr:choice:2024:fantasy']);
  });

  it('keeps the current Choice year when its index lists no categories, notes it, and drops only years older than those kept', async () => {
    const page2025 = PAGES['/choiceawards/best-books-2025']!;
    const { service, calls, failed, replaced } = setup({
      feeds: [{ feedKey: 'gr:choice:2026' }, { feedKey: 'gr:choice:2026:fantasy' }, { feedKey: 'gr:choice:2023:fantasy' }],
      override: (path) => {
        if (path === '/choiceawards/best-books-2026') return { status: 200, body: '<html><body>A changed page</body></html>' };
        if (path === '/choiceawards/best-books-2024') return { status: 200, body: page2025.replaceAll('2025', '2024') };
        return null;
      },
    });
    await service.run(true);
    expect(replaced.some((feed) => feed.feedKey.startsWith('gr:choice:2024:'))).toBe(true);
    expect(calls.deleteFeeds.flat()).toContain('gr:choice:2023:fantasy');
    expect(calls.deleteFeeds.flat()).not.toContain('gr:choice:2026:fantasy');
    expect(calls.deleteFeeds.flat()).not.toContain('gr:choice:2026');
    expect(failed).toContainEqual(['gr:choice:2026', 'Choice index listed no categories; its stored feeds are kept']);
  });

  it('says nothing about a year with only its index row stored, and notes a changed index once when no year is kept', async () => {
    const empty = { status: 200, body: '<html><body>A changed page</body></html>' };
    const bare = setup({
      feeds: [{ feedKey: 'gr:choice:2026' }],
      override: (path) => (path === '/choiceawards/best-books-2026' ? { status: 404, body: '' } : null),
    });
    await bare.service.run(true);
    expect(bare.failed.filter(([key]) => key === 'gr:choice:2026')).toEqual([]);
    const changed = setup({
      feeds: [{ feedKey: 'gr:choice:2026:fantasy' }],
      override: (path) => (path.startsWith('/choiceawards/best-books-') ? empty : null),
    });
    await changed.service.run(true);
    expect(changed.failed.filter(([key]) => key === 'gr:choice:2026')).toEqual([
      ['gr:choice:2026', 'Choice index listed no categories; its stored feeds are kept'],
    ]);
  });

  it('stays running until the orphan cleanup is done, and stops running even if it fails', async () => {
    const { service, repo } = setup({ feeds: quietNight });
    const seen: boolean[] = [];
    repo.deleteOrphanItems = () => {
      seen.push(service.status().running);
      return Promise.resolve(0);
    };
    await service.run(false);
    expect(seen).toEqual([true]);
    expect(service.status().running).toBe(false);
    repo.deleteOrphanItems = () => Promise.reject(new Error('db gone'));
    // A crash ends the pass as failed and says so in the status (V-08), instead of escaping as a bare rejection.
    await expect(service.run(false)).resolves.toMatchObject({ stopReason: 'crashed: db gone' });
    expect(service.status()).toMatchObject({ running: false, finishedAt: expect.any(String) });
  });

  it('runs once at a time', async () => {
    const { service, paths } = setup({ feeds: quietNight });
    const first = service.start(false);
    const second = service.start(true);
    expect(first.running).toBe(true);
    expect(second.running).toBe(true);
    await vi.waitFor(() => expect(service.status().running).toBe(false));
    expect(paths).toHaveLength(nightlyPaths.length);
  });

  it('reads the Paris list weekly in the pass, and nooSFere and Livraddict never in a pass', async () => {
    const stale = [...awardPass(NOW - DAY), ...periodicPass(NOW - 3 * DAY), ...readerPass(NOW - 30 * DAY)];
    const night = setup({ feeds: stale, sources: { disabled: [] } });
    await night.service.run(true);
    expect(night.paths.filter((path) => path.includes('opendata.paris.fr'))).toHaveLength(1);
    expect(night.paths.some((path) => path.includes('livraddict.com') || path.includes('noosfere.org'))).toBe(false);
    const fresh = setup({ feeds: quietNight });
    await fresh.service.run(false);
    expect(fresh.paths.some((path) => path.includes('opendata.paris.fr'))).toBe(false);
  }, 60_000);

  it('reads nooSFere and Livraddict in the slow slot when turned on: a few pages, 30 s apart, the URLs a reader opens', async () => {
    const off = setup({ feeds: [...quietNight, ...readerPass(NOW - 30 * DAY)] });
    await off.service.slowPass();
    expect(off.paths).toEqual([]);
    const on = setup({ feeds: [...quietNight, ...readerPass(NOW - 30 * DAY)], sources: { disabled: [] } });
    const start = on.clock();
    await on.service.slowPass();
    const sites = on.paths.filter((path) => path.includes('noosfere.org') || path.includes('livraddict.com'));
    expect(sites[0]).toBe('https://www.noosfere.org/livres/parutions.asp?interv=mois');
    expect(sites.filter((path) => path.includes('niourf.asp'))).toHaveLength(2);
    expect(sites.filter((path) => path.includes('livraddict.com'))).toEqual([
      'https://www.livraddict.com/biblio/toplivres.php?g=Fantasy',
      'https://www.livraddict.com/biblio/toplivres.php?g=Science-Fiction',
    ]);
    expect(on.clock() - start).toBeGreaterThanOrEqual((on.paths.length - 1) * 30_000);
  }, 60_000);

  it('stops a French site for a day after a challenge, says so, and skips it until then', async () => {
    const blocked = (path: string) => (path.includes('noosfere.org') ? { status: 403, body: '<title>Just a moment...</title>' } : null);
    const first = setup({ sources: { disabled: [] }, override: blocked });
    await first.service.slowPass();
    expect(first.paths.filter((path) => path.includes('noosfere.org'))).toHaveLength(1);
    expect(first.paths.some((path) => path.includes('livraddict.com'))).toBe(true);
    const stop = first.stored.get('stop:noosfere') as { until: string; reason: string };
    const left = Date.parse(stop.until) - first.clock();
    expect(left).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
    expect(left).toBeGreaterThan(23 * 60 * 60 * 1000);
    expect(stop.reason).toMatch(/bot challenge on www\.noosfere\.org/);
    first.paths.length = 0;
    await first.service.slowPass();
    expect(first.paths.some((path) => path.includes('noosfere.org'))).toBe(false);
  }, 60_000);
});
