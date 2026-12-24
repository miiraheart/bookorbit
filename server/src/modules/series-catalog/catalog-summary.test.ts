import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { catalogColumns, nextRefreshAt } from './catalog-summary';
import { toCatalogEntries, type CatalogEntryDraft, type HardcoverSeriesAnswer } from './hardcover-catalog';

const TODAY = new Date('2026-12-18T12:00:00Z');
const DAY = 86_400_000;

const entry = (position: string | null, kind: CatalogEntryDraft['kind'], releaseDate: string | null, released: boolean): CatalogEntryDraft => ({
  providerBookId: String(position),
  authors: [],
  coverUrl: null,
  isbn13s: [],
  providerSlug: null,
  title: `Book ${position}`,
  position,
  kind,
  releaseDate,
  releasePrecision: releaseDate ? 'day' : 'none',
  released,
});

describe('catalogColumns', () => {
  it('gives The Wheel of Time its last book 14, fourteen released, none announced', () => {
    const body = JSON.parse(readFileSync(join(__dirname, 'test-fixtures', 'hardcover-series-the-wheel-of-time.json'), 'utf8')) as {
      data: { series: HardcoverSeriesAnswer[] };
    };
    const wot = body.data.series.find((series) => series.id === 1097)!;
    expect(catalogColumns(toCatalogEntries(wot, TODAY))).toEqual({
      lastReleasedPosition: '14',
      releasedMainCount: 14,
      announcedCount: 0,
      nextReleaseDate: null,
    });
  });

  it('counts books still to come and names the next date, leaving box sets and companions out', () => {
    expect(
      catalogColumns([
        entry('1', 'main', '2020-01-02', true),
        entry('2', 'main', '2027-03-12', false),
        entry('2.5', 'novella', '2027-01-20', false),
        entry('3', 'main', null, false),
        entry('1', 'compilation', '2028-01-02', false),
        entry(null, 'companion', '2026-12-30', false),
      ]),
    ).toEqual({ lastReleasedPosition: '1', releasedMainCount: 1, announcedCount: 3, nextReleaseDate: '2027-01-20' });
  });
});

describe('nextRefreshAt', () => {
  it.each([
    ['a book out within 30 days: tomorrow', { state: 'linked' as const, finished: false, nextReleaseDate: '2027-01-10' }, 1],
    ['a book dated only by a year that has begun: in a week', { state: 'linked' as const, finished: false, nextReleaseDate: '2026-01-01' }, 7],
    ['an unfinished series: in a week', { state: 'linked' as const, finished: false, nextReleaseDate: null }, 7],
    ['a finished series: in a month', { state: 'linked' as const, finished: true, nextReleaseDate: null }, 30],
    ['a series the provider does not know: in a month', { state: 'not_found' as const, finished: false, nextReleaseDate: null }, 30],
    ['a provider with no key: tomorrow', { state: 'disabled' as const, finished: false, nextReleaseDate: null }, 1],
  ])('%s', (_name, input, days) => {
    expect(nextRefreshAt(input, TODAY)).toEqual(new Date(TODAY.getTime() + days * DAY));
  });

  it('waits for a person while several series could be the one', () => {
    expect(nextRefreshAt({ state: 'ambiguous', finished: false, nextReleaseDate: null }, TODAY)).toBeNull();
  });
});

describe('catalogColumns on The Stormlight Archive', () => {
  it('names book 5 as the last out, six books to come and Horneater next', () => {
    const body = JSON.parse(readFileSync(join(__dirname, 'test-fixtures', 'hardcover-series-the-stormlight-archive.json'), 'utf8')) as {
      data: { series: HardcoverSeriesAnswer[] };
    };
    const stormlight = body.data.series.find((series) => series.canonical_id === null)!;
    expect(catalogColumns(toCatalogEntries(stormlight, TODAY))).toEqual({
      lastReleasedPosition: '5',
      releasedMainCount: 5,
      announcedCount: 6,
      nextReleaseDate: '2027-12-01',
    });
  });
});
