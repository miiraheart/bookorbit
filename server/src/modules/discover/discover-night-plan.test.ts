import { describe, expect, it } from 'vitest';

import { ALL_PRIZES } from './discover-french.config';
import { choiceIndexKey, prizeFeedKey } from './discover-feeds';
import { periodicFeedKeys, planNight, type PlannedFeed } from './discover-night-plan';

const NOW = new Date(2026, 11, 18, 3, 30).getTime();
const DAY = 86_400_000;

const tried = (feedKey: string, at: number, lastError: string | null = null): PlannedFeed => ({ feedKey, lastAttemptAt: new Date(at), lastError });

/** Every feed read a day ago, as after a good night. */
function readYesterday(): PlannedFeed[] {
  const at = NOW - DAY;
  return [
    tried(choiceIndexKey(2026), at),
    ...ALL_PRIZES.map((prize) => tried(prizeFeedKey(prize), at)),
    ...periodicFeedKeys().map((key) => tried(key, at)),
  ];
}

const without =
  (...prefixes: string[]) =>
  (feedKey: string) =>
    !prefixes.some((prefix) => feedKey.startsWith(prefix));

describe('Discover night plan', () => {
  it('plans no award pass when every award source is off, instead of a full one every night', () => {
    expect(planNight([], NOW, false, without('gr:choice:', 'gr:award:', 'wp:')).awards).toEqual([]);
    expect(planNight([], NOW, false).awards).toBe('full');
  });

  it('dates the last award pass by the prizes when the Choice awards are off', () => {
    const feeds = readYesterday().filter((feed) => !feed.feedKey.startsWith('gr:choice:'));
    expect(planNight(feeds, NOW, false, without('gr:choice:')).awards).toEqual([]);
    expect(planNight(feeds, NOW, false).awards).toBe('full');
  });

  it('retries only the prizes the settings allow', () => {
    const [first, second] = ALL_PRIZES;
    const feeds = [...readYesterday(), tried(prizeFeedKey(first!), NOW - DAY, 'HTTP 503'), tried(prizeFeedKey(second!), NOW - DAY, 'HTTP 503')];
    const plan = planNight(feeds, NOW, false, (feedKey) => feedKey !== prizeFeedKey(second!));
    expect(plan.awards).toEqual([first]);
  });

  it('never makes the twice-weekly pages due when every one of them is off, and judges only the ones left on', () => {
    expect(planNight(readYesterday(), NOW, false, without('gr:lists:', 'gr:new:', 'gr:popular:')).periodic).toBe(false);
    const neverTriedNew = readYesterday().filter((feed) => !feed.feedKey.startsWith('gr:new:'));
    expect(planNight(neverTriedNew, NOW, false).periodic).toBe(true);
    expect(planNight(neverTriedNew, NOW, false, without('gr:new:')).periodic).toBe(false);
  });
});
