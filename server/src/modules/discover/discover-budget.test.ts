import { describe, expect, it } from 'vitest';

import { DISCOVER_POLITENESS } from './discover.config';
import { awardPass, DAY, nightlyPaths, NOW, periodicPass, setup, storedList } from './discover-refresh.test-helpers';
import { GENRE_SOURCES } from './discover-sources.config';

/** Four Wikipedia prize pages and at most 25 winners matched by autocomplete, on the twice-weekly nights. */
const FRENCH_WIKI = 4 + 25;
/** The French genre prizes' Goodreads pages in this harness (paged ones up to their page cap, the others answer 404 once). */
const FRENCH_AWARDS = 11;

/** Five lists per genre, none shared: the most list pages a night can read. */
const fullCatalogues = GENRE_SOURCES.flatMap((source, tabIndex) =>
  [1, 2, 3, 4, 5].map((place) => storedList(`${tabIndex + 1}0${place}`, { [source.tab]: place })),
);

async function requestsFor(feeds: Parameters<typeof setup>[0]['feeds'], full = false): Promise<number> {
  const { service, paths } = setup({ feeds, lists: fullCatalogues });
  const status = await service.run(full);
  expect(status.stopReason).toBeNull();
  expect(status.requests).toBe(paths.length);
  return paths.length;
}

describe('Discover request budget', () => {
  it('raises the cap on purpose, above the largest planned pass and no higher than needed', () => {
    expect(DISCOVER_POLITENESS.maxRequestsPerRun).toBe(200);
    expect(DISCOVER_POLITENESS.spacingMs).toBe(6_000);
  });

  /** 46 award pages here: two Choice indexes and their 26 categories, then one page per prize (Goodreads needs a second for some). */
  it('keeps every kind of night under about 150 requests, and the admin pass under the cap', async () => {
    const plain = await requestsFor([...awardPass(NOW - DAY), ...periodicPass(NOW - DAY)]);
    const twiceWeekly = await requestsFor([...awardPass(NOW - DAY), ...periodicPass(NOW - 3 * DAY)]);
    const awards = await requestsFor([...awardPass(NOW - 7 * DAY), ...periodicPass(NOW - 3 * DAY)]);
    const admin = await requestsFor([], true);
    expect({ plain, twiceWeekly, awards, admin }).toEqual({
      plain: nightlyPaths.length + 45,
      twiceWeekly: nightlyPaths.length + 27 + FRENCH_WIKI + 45,
      awards: nightlyPaths.length + 45 + 46 + FRENCH_AWARDS,
      admin: nightlyPaths.length + 27 + FRENCH_WIKI + 45 + 46 + FRENCH_AWARDS,
    });
    expect(Math.max(plain, twiceWeekly, awards)).toBeLessThan(150);
    expect(admin).toBeLessThan(DISCOVER_POLITENESS.maxRequestsPerRun);
    expect((Math.max(plain, twiceWeekly, awards) * DISCOVER_POLITENESS.spacingMs) / 60_000).toBeLessThan(15);
  }, 60_000);
});
