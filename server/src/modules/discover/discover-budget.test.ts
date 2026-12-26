import { describe, expect, it } from 'vitest';

import { DISCOVER_POLITENESS } from './discover.config';
import { DISCOVER_MATCHING } from './discover-french.config';
import { GOOGLE_BOOKS_LIMITS, GOOGLE_BOOKS_QUERIES } from './discover-google-books.config';
import { DISCOVER_OWNERSHIP } from './discover-holdings';
import { appleLookups, awardPass, DAY, nightlyPaths, NOW, periodicPass, setup, storedList } from './discover-refresh.test-helpers';
import { GENRE_SOURCES } from './discover-sources.config';

const EXTRA_LOOKUPS = DISCOVER_MATCHING.lookupsPerRun - appleLookups;
const WIKI_PAGES = 4;
/** The Paris list when due; nooSFere and Livraddict are read in their own slow slot, not in a pass. */
const READERS = 1;
const READERS_FULL = 1;
/** Book checks after every pass, full ones included, on their own allowance. */
const CHECKS = DISCOVER_OWNERSHIP.checksPerNight;
/** The French genre prizes' Goodreads pages in this harness (paged ones up to their page cap, the others answer 404 once). */
const FRENCH_AWARDS = 11;
/** Google Books with a key and every page full: the most it asks a night. */
const GOOGLE_PAGES = GOOGLE_BOOKS_QUERIES.length * GOOGLE_BOOKS_LIMITS.pages;
/** Goodreads paths are asked without an origin; every other source by its full address. */
const isGoodreads = (path: string) => path.startsWith('/');
const isTitleLookup = (path: string) => path.startsWith('/book/auto_complete') && !/q=97[89]\d{10}$/.test(path);

/** A full page of French new releases, each ISBN new, so every one asks Goodreads for its edition. */
function googlePages() {
  let next = 0;
  return (path: string) => {
    if (!path.startsWith('https://www.googleapis.com/')) return null;
    const items = [...Array(GOOGLE_BOOKS_LIMITS.maxResults).keys()].map(() => ({
      volumeInfo: {
        title: `Nouveauté ${next}`,
        publishedDate: '2026-12-01',
        industryIdentifiers: [{ type: 'ISBN_13', identifier: String(9782000000000 + next++) }],
      },
    }));
    return { status: 200, body: JSON.stringify({ totalItems: 1000, items }) };
  };
}

/** Five lists per genre, none shared: the most list pages a night can read. */
const fullCatalogues = GENRE_SOURCES.flatMap((source, tabIndex) =>
  [1, 2, 3, 4, 5].map((place) => storedList(`${tabIndex + 1}0${place}`, { [source.tab]: place })),
);

/** More library copies titled like Discover books than any allowance, so every night spends its whole book-check allowance. */
const PAIRS = [...Array(400).keys()].map((n) => ({ itemKey: `gr:${900_000 + n}`, libraryKey: `gr:${800_000 + n}` }));

async function pathsFor(
  feeds: Parameters<typeof setup>[0]['feeds'],
  { full = false, googleBooks = true, appleCharts = true } = {},
): Promise<string[]> {
  const google = googlePages();
  const { service, paths } = setup({
    feeds,
    lists: fullCatalogues,
    pairs: PAIRS,
    ...(googleBooks ? { googleBooksKey: 'k' } : {}),
    override: (path) =>
      !appleCharts && path.startsWith('https://itunes.apple.com/')
        ? { status: 200, body: '{"feed":{"entry":[]}}' }
        : googleBooks
          ? google(path)
          : null,
  });
  const status = await service.run(full);
  expect(status.stopReason).toBeNull();
  expect(status.requests).toBe(paths.length);
  return paths;
}

async function requestsFor(feeds: Parameters<typeof setup>[0]['feeds'], full = false) {
  const paths = await pathsFor(feeds, { full });
  return { total: paths.length, goodreads: paths.filter(isGoodreads).length };
}

describe('Discover request budget', () => {
  it('raises the cap on purpose, above the largest planned pass and no higher than needed', () => {
    expect(DISCOVER_POLITENESS.maxRequestsPerRun).toBe(240);
    expect(DISCOVER_POLITENESS.spacingMs).toBe(6_000);
  });

  /** 46 award pages here: two Choice indexes and their 26 categories, then one page per prize (Goodreads needs a second for some). */
  it('keeps Goodreads at 200 requests a night, every pass under 20 minutes and every run under the cap, with Google Books', async () => {
    const plain = await requestsFor([...awardPass(NOW - DAY), ...periodicPass(NOW - DAY)]);
    const twiceWeekly = await requestsFor([...awardPass(NOW - DAY), ...periodicPass(NOW - 3 * DAY)]);
    const awards = await requestsFor([...awardPass(NOW - 7 * DAY), ...periodicPass(NOW - 3 * DAY)]);
    const admin = await requestsFor([], true);
    expect({ plain: plain.total, twiceWeekly: twiceWeekly.total, awards: awards.total, admin: admin.total }).toEqual({
      plain: nightlyPaths.length + GOOGLE_PAGES + EXTRA_LOOKUPS + READERS + 45 + CHECKS,
      twiceWeekly: nightlyPaths.length + GOOGLE_PAGES + 27 + WIKI_PAGES + EXTRA_LOOKUPS + READERS + 45 + CHECKS,
      awards: nightlyPaths.length + GOOGLE_PAGES + 45 + 46 + FRENCH_AWARDS + EXTRA_LOOKUPS + READERS + CHECKS,
      admin: nightlyPaths.length + GOOGLE_PAGES + 27 + WIKI_PAGES + EXTRA_LOOKUPS + READERS_FULL + 45 + 46 + FRENCH_AWARDS + CHECKS,
    });
    // The hard Goodreads total a night stays at 200; the other sources count against the run cap and the 20 minutes.
    expect(Math.max(plain.goodreads, twiceWeekly.goodreads, awards.goodreads)).toBeLessThanOrEqual(200);
    const nights = Math.max(plain.total, twiceWeekly.total, awards.total);
    // The pass keeps its 20 minutes; the book checks follow on their own, wider spacing.
    expect(((nights - CHECKS) * DISCOVER_POLITENESS.spacingMs) / 60_000).toBeLessThan(20);
    expect((CHECKS * DISCOVER_OWNERSHIP.spacingMs) / 60_000).toBeLessThanOrEqual(15);
    expect(Math.max(nights - CHECKS, admin.total - CHECKS)).toBeLessThan(DISCOVER_POLITENESS.maxRequestsPerRun);
  }, 60_000);

  it('gives the prize winners their lookups before Google Books new releases take the rest', async () => {
    const night = [...awardPass(NOW - DAY), ...periodicPass(NOW - 3 * DAY)];
    // Apple's charts empty, so lookups are left once Apple's books are matched.
    const withoutGoogle = (await pathsFor(night, { googleBooks: false, appleCharts: false })).filter(isTitleLookup).length;
    const withGoogle = (await pathsFor(night, { appleCharts: false })).filter(isTitleLookup).length;
    expect(withoutGoogle).toBeGreaterThan(0);
    expect(withGoogle).toBe(withoutGoogle);
  }, 60_000);

  it('gives the Paris list its lookups before Google Books new releases take the rest', async () => {
    const night = [...awardPass(NOW - DAY), ...periodicPass(NOW - DAY)];
    const parisRead = (paths: string[]) => paths.some((path) => path.startsWith('https://opendata.paris.fr/'));
    const without = await pathsFor(night, { googleBooks: false, appleCharts: false });
    const withKey = await pathsFor(night, { appleCharts: false });
    expect(parisRead(without) && parisRead(withKey)).toBe(true);
    expect(without.filter(isTitleLookup).length).toBeGreaterThan(0);
    expect(withKey.filter(isTitleLookup).length).toBe(without.filter(isTitleLookup).length);
  }, 60_000);
});
