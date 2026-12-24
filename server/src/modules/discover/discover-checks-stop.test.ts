import { CronTime } from 'cron';
import { describe, expect, it } from 'vitest';

import { SYSTEM_TIME_ZONE } from '../../common/utils/timezone.utils';
import { NOW, quietNight, setup } from './discover-refresh.test-helpers';
import { DISCOVER_NIGHTLY_CRON } from './discover-sources.config';

const HOUR = 60 * 60 * 1000;
const PAIRS = [{ itemKey: 'gr:1', libraryKey: 'gr:2', title: 'checked book', author: null, copyAuthor: null }];
const isCheck = (path: string) => path === '/book/auto_complete?format=json&q=checked%20book';

function nextNightlyStart(from: number): number {
  return new CronTime(DISCOVER_NIGHTLY_CRON, SYSTEM_TIME_ZONE).getNextDateFrom(new Date(from)).toMillis();
}

describe('Book checks stop: storage failures and timing', () => {
  it('skips the checks when their stop cannot be read, and the pass still prunes and cleans up', async () => {
    const t = setup({ feeds: quietNight, pairs: PAIRS });
    const sources = t.french.sources;
    t.french.sources = (keys) => (keys.includes('stop:checks') ? Promise.reject(new Error('db gone')) : sources(keys));

    const status = await t.service.run(false);

    expect(t.paths.filter(isCheck)).toEqual([]);
    expect(status.stopReason).toBeNull();
    expect(t.calls.prune).toBe(1);
    expect(t.calls.deleteOrphanItems).toBe(1);
  });

  it('lets the pass finish when the stop after a bot check cannot be written', async () => {
    const t = setup({ feeds: quietNight, pairs: PAIRS, override: (path) => (isCheck(path) ? { status: 202, body: '' } : null) });
    t.french.saveSource = () => Promise.reject(new Error('db gone'));

    const status = await t.service.run(false);

    expect(t.paths.filter(isCheck)).toHaveLength(1);
    expect(status.stopReason).toBeNull();
    expect(t.calls.prune).toBe(1);
    expect(t.calls.deleteOrphanItems).toBe(1);
  });

  it('counts the stop from the bot check, so checks that cross the nightly start stay stopped after it', async () => {
    let jump = 0;
    const t = setup({
      feeds: quietNight,
      pairs: PAIRS,
      override: (path) => {
        if (!isCheck(path)) return null;
        jump = 2 * HOUR;
        return { status: 202, body: '' };
      },
    });
    const base = t.service.fetchDeps;
    const shift = nextNightlyStart(NOW) - HOUR - NOW;
    t.service.fetchDeps = { ...base, now: () => base.now() + shift + jump };

    await t.service.run(false);

    const failedAt = t.service.fetchDeps.now();
    const stop = t.stored.get('stop:checks') as { until: string };
    expect(Date.parse(stop.until)).toBeGreaterThan(failedAt);
    expect(Date.parse(stop.until)).toBeLessThanOrEqual(nextNightlyStart(failedAt));
  });

  it('runs the checks on the clock the service holds when they start, not the one the pass started with', async () => {
    // A day later, so the next nightly start (the stop's cap) moves too and the two clocks cannot give the same end.
    const shift = 24 * HOUR;
    let swapped = false;
    const t = setup({
      feeds: quietNight,
      pairs: PAIRS,
      override: (path) => {
        if (isCheck(path)) return { status: 202, body: '' };
        if (!swapped) {
          swapped = true;
          const base = t.service.fetchDeps;
          t.service.fetchDeps = { ...base, now: () => base.now() + shift };
        }
        return null;
      },
    });

    await t.service.run(false);

    const at = t.service.fetchDeps.now();
    const stop = t.stored.get('stop:checks') as { until: string };
    expect(Date.parse(stop.until)).toBe(at + Math.min(18 * HOUR, nextNightlyStart(at) - at));
  });
});
