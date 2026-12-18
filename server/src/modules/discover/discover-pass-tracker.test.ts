import type { DiscoverRefreshStatus } from '@bookorbit/types';

import { DiscoverChallengeError } from './discover-fetcher';
import { plannedFeedCount } from './discover-night-plan';
import { DiscoverPassTracker } from './discover-pass-tracker';
import type { DiscoverRunCounts } from './discover-refresh-runs.repository';
import type { DiscoverRefreshRunsService } from './discover-refresh-runs.service';

function setup() {
  const writes: { counts: DiscoverRunCounts; now: boolean }[] = [];
  const ended: { status: string; counts: DiscoverRunCounts; failure: unknown }[] = [];
  let opened = 0;
  const runs = {
    begin: () => {
      opened += 1;
      return Promise.resolve({
        id: 41,
        report: (counts: DiscoverRunCounts, now = false) => {
          writes.push({ counts, now });
          return Promise.resolve();
        },
        end: (status: string, counts: DiscoverRunCounts, failure: unknown) => {
          ended.push({ status, counts, failure });
          return Promise.resolve();
        },
      });
    },
    latestStatus: vi.fn((): Promise<DiscoverRefreshStatus | null> => Promise.resolve(null)),
  };
  const tracker = new DiscoverPassTracker(runs as unknown as DiscoverRefreshRunsService);
  return { tracker, writes, ended, runs, opened: () => opened };
}

describe('DiscoverPassTracker progress', () => {
  it('writes the source it moves to at once, marks the one before done, and ends with the exact count read', async () => {
    const { tracker, writes, ended } = setup();
    expect(tracker.claim(0)).toBe(true);
    await tracker.open('nightly', null);
    tracker.plan(10);
    await tracker.enter('goodreads-charts', 1);
    tracker.feedOk();
    await tracker.enter('goodreads-charts', 2);
    tracker.feedOk();
    await tracker.enter('apple-fr', 3);
    tracker.feedFailed();

    expect(writes.filter((write) => write.now).map((write) => write.counts.currentSource)).toEqual(['goodreads-charts', 'apple-fr']);
    expect(writes.at(-1)!.counts).toMatchObject({ feedsPlanned: 10, doneSources: ['goodreads-charts'], currentSource: 'apple-fr' });

    await tracker.close(5, 3, 'nightly', 0);
    expect(ended[0]).toMatchObject({
      status: 'completed',
      counts: { feedsOk: 2, feedsFailed: 1, feedsPlanned: 3, currentSource: null, doneSources: ['goodreads-charts', 'apple-fr'] },
      failure: null,
    });
  });

  it('only ever raises the plan, never below the feeds already read', () => {
    const { tracker } = setup();
    tracker.claim(0);
    tracker.plan(5);
    tracker.plan(3);
    expect(tracker.status().feedsPlanned).toBe(5);
    for (let i = 0; i < 7; i++) tracker.feedOk();
    expect(tracker.status().feedsPlanned).toBe(7);
  });

  it('keeps the source a stopped pass was reading out of the done ones, and its plan as it stood', async () => {
    const { tracker, ended } = setup();
    tracker.claim(0);
    await tracker.open('full', 7);
    tracker.plan(20);
    await tracker.enter('goodreads-charts', 1);
    tracker.stopped(new DiscoverChallengeError('/book/show/1', 'www.goodreads.com'));
    await tracker.close(5, 1, 'full', 0);
    expect(ended[0]).toMatchObject({
      status: 'failed',
      counts: { feedsPlanned: 20, doneSources: [], currentSource: null },
      failure: { code: 'challenge' },
    });
  });

  it('settles whenOpened once the run row exists, so Refresh now can answer from it', async () => {
    const { tracker, opened } = setup();
    tracker.claim(0);
    let settled = false;
    const waiting = tracker.whenOpened().then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await tracker.open('full', 7);
    await waiting;
    expect(opened()).toBe(1);
    expect(tracker.status().runId).toBe(41);
  });
});

describe('plannedFeedCount', () => {
  const feeds = [
    'gr:chart:all:week',
    'gr:new:fantasy',
    'gr:lists:fantasy',
    'gr:award:booker',
    'gr:award:goncourt',
    'gr:choice:2026',
    'ap:top:fr',
  ].map((feedKey) => ({
    feedKey,
    lastAttemptAt: null,
    lastError: null,
  }));

  it('counts the twice-weekly pages only on their night, the prizes the plan names, and nothing turned off', () => {
    const all = () => true;
    expect(plannedFeedCount(feeds, { periodic: true, awards: 'full' }, all)).toBe(7);
    expect(plannedFeedCount(feeds, { periodic: false, awards: [{ key: 'booker' } as never] }, all)).toBe(3);
    expect(plannedFeedCount(feeds, { periodic: false, awards: [] }, (key) => !key.startsWith('ap:'))).toBe(1);
  });
});
