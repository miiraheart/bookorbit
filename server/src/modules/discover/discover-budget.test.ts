import { describe, expect, it } from 'vitest';

import { DISCOVER_POLITENESS } from './discover.config';
import { DISCOVER_MATCHING } from './discover-french.config';
import { DISCOVER_OWNERSHIP } from './discover-holdings';
import { NOOSFERE_LIMITS } from './discover-noosfere.config';
import { LIVRADDICT_TOPS, READER_LISTS } from './discover-reader-lists.config';
import { appleLookups, awardPass, DAY, nightlyPaths, NOW, periodicPass, setup, storedList } from './discover-refresh.test-helpers';
import { GENRE_SOURCES } from './discover-sources.config';

const EXTRA_LOOKUPS = DISCOVER_MATCHING.lookupsPerRun - appleLookups;
const WIKI_PAGES = 4;
/** French reader lists due: three Livraddict tops and the Paris list (all ten tops on a full pass). */
const READERS = READER_LISTS.livraddictPerNight + 1;
const READERS_FULL = LIVRADDICT_TOPS.length + 1;
/** Book checks after the pass, on their own allowance. */
const CHECKS = DISCOVER_OWNERSHIP.checksPerNight;
const CHECKS_FULL = DISCOVER_OWNERSHIP.checksPerFullPass;
/** nooSFere's month page and its new book pages, on the twice-weekly nights. */
const NOOSFERE = NOOSFERE_LIMITS.months + NOOSFERE_LIMITS.bookPagesPerRun;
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
  it('keeps every kind of night under 200 requests (20 minutes) with its book checks, and every pass under the cap', async () => {
    const plain = await requestsFor([...awardPass(NOW - DAY), ...periodicPass(NOW - DAY)]);
    const twiceWeekly = await requestsFor([...awardPass(NOW - DAY), ...periodicPass(NOW - 3 * DAY)]);
    const awards = await requestsFor([...awardPass(NOW - 7 * DAY), ...periodicPass(NOW - 3 * DAY)]);
    const admin = await requestsFor([], true);
    expect({ plain, twiceWeekly, awards, admin }).toEqual({
      plain: nightlyPaths.length + EXTRA_LOOKUPS + READERS + 45 + CHECKS,
      twiceWeekly: nightlyPaths.length + 27 + WIKI_PAGES + EXTRA_LOOKUPS + NOOSFERE + READERS + 45 + CHECKS,
      awards: nightlyPaths.length + 45 + 46 + FRENCH_AWARDS + EXTRA_LOOKUPS + READERS + CHECKS,
      admin: nightlyPaths.length + 27 + WIKI_PAGES + EXTRA_LOOKUPS + NOOSFERE + READERS_FULL + 45 + 46 + FRENCH_AWARDS + CHECKS_FULL,
    });
    const nights = Math.max(plain, twiceWeekly, awards);
    expect(nights).toBeLessThan(200);
    expect((nights * DISCOVER_POLITENESS.spacingMs) / 60_000).toBeLessThan(20);
    expect(Math.max(nights - CHECKS, admin - CHECKS_FULL)).toBeLessThan(DISCOVER_POLITENESS.maxRequestsPerRun);
  }, 60_000);
});
