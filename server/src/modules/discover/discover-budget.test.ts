import { describe, expect, it } from 'vitest';

import { DISCOVER_POLITENESS } from './discover.config';
import { DISCOVER_MATCHING } from './discover-french.config';
import { DISCOVER_OWNERSHIP } from './discover-holdings';
import { appleLookups, appleNight, awardPass, DAY, nightlyPaths, NOW, periodicPass, setup, storedList } from './discover-refresh.test-helpers';
import { GENRE_SOURCES } from './discover-sources.config';

/** A night's lookups Apple's books leave to the other sources; a full pass has fewer lookups, all of them Apple's here. */
const EXTRA_LOOKUPS = DISCOVER_MATCHING.lookupsPerNight - appleLookups;
const FULL_APPLE = appleNight(DISCOVER_MATCHING.lookupsPerRun);
const FULL_BASE = nightlyPaths.length - appleLookups + FULL_APPLE.lookups;
const FULL_EXTRA = DISCOVER_MATCHING.lookupsPerRun - FULL_APPLE.lookups;
const WIKI_PAGES = 4;
/** The Paris list when due; nooSFere and Livraddict are read in their own slow slot, not in a pass. */
const READERS = 1;
const READERS_FULL = 1;
/** Book checks after every pass, full ones included, on their own allowance. */
const CHECKS = DISCOVER_OWNERSHIP.checksPerNight;
/** The French genre prizes' Goodreads pages in this harness (paged ones up to their page cap, the others answer 404 once). */
const FRENCH_AWARDS = 11;

/** Five lists per genre, none shared: the most list pages a night can read. */
const fullCatalogues = GENRE_SOURCES.flatMap((source, tabIndex) =>
  [1, 2, 3, 4, 5].map((place) => storedList(`${tabIndex + 1}0${place}`, { [source.tab]: place })),
);

/** More library copies titled like Discover books than any allowance, so every night spends its whole book-check allowance. */
const PAIRS = [...Array(400).keys()].map((n) => ({ itemKey: `gr:${900_000 + n}`, libraryKey: `gr:${800_000 + n}` }));

async function requestsFor(feeds: Parameters<typeof setup>[0]['feeds'], full = false): Promise<number> {
  const { service, paths } = setup({ feeds, lists: fullCatalogues, pairs: PAIRS });
  const status = await service.run(full);
  expect(status.stopReason).toBeNull();
  expect(status.requests).toBe(paths.length);
  return paths.length;
}

describe('Discover request budget', () => {
  it('raises the cap on purpose, above the largest planned pass and no higher than needed', () => {
    expect(DISCOVER_POLITENESS.maxRequestsPerRun).toBe(220);
    expect(DISCOVER_POLITENESS.spacingMs).toBe(6_000);
  });

  /** 46 award pages here: two Choice indexes and their 26 categories, then one page per prize (Goodreads needs a second for some). */
  it('keeps every kind of night under 220 requests (22 minutes) with its book checks, and every pass under the cap', async () => {
    const plain = await requestsFor([...awardPass(NOW - DAY), ...periodicPass(NOW - DAY)]);
    const twiceWeekly = await requestsFor([...awardPass(NOW - DAY), ...periodicPass(NOW - 3 * DAY)]);
    const awards = await requestsFor([...awardPass(NOW - 7 * DAY), ...periodicPass(NOW - 3 * DAY)]);
    const admin = await requestsFor([], true);
    expect({ plain, twiceWeekly, awards, admin }).toEqual({
      plain: nightlyPaths.length + EXTRA_LOOKUPS + READERS + 45 + CHECKS,
      twiceWeekly: nightlyPaths.length + 27 + WIKI_PAGES + EXTRA_LOOKUPS + READERS + 45 + CHECKS,
      awards: nightlyPaths.length + 45 + 46 + FRENCH_AWARDS + EXTRA_LOOKUPS + READERS + CHECKS,
      admin: FULL_BASE + 27 + WIKI_PAGES + FULL_EXTRA + READERS_FULL + 45 + 46 + FRENCH_AWARDS + CHECKS,
    });
    const nights = Math.max(plain, twiceWeekly, awards);
    expect(nights).toBeLessThan(200);
    // The pass keeps its 20 minutes; the book checks follow on their own, wider spacing.
    expect(((nights - CHECKS) * DISCOVER_POLITENESS.spacingMs) / 60_000).toBeLessThan(20);
    expect((CHECKS * DISCOVER_OWNERSHIP.spacingMs) / 60_000).toBeLessThanOrEqual(15);
    expect(Math.max(nights - CHECKS, admin - CHECKS)).toBeLessThan(DISCOVER_POLITENESS.maxRequestsPerRun);
  }, 60_000);
});
