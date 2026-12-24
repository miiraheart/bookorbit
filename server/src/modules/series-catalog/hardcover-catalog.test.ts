import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { pickHardcoverSeries, releasePrecisionOf, toCatalogEntries, type HardcoverSeriesAnswer } from './hardcover-catalog';

function fixture(name: string): HardcoverSeriesAnswer[] {
  const body = JSON.parse(readFileSync(join(__dirname, 'test-fixtures', `${name}.json`), 'utf8')) as { data: { series: HardcoverSeriesAnswer[] } };
  return body.data.series;
}

const TODAY = new Date('2026-12-18T12:00:00Z');

describe('pickHardcoverSeries', () => {
  it('takes the one real series when Hardcover also returns stubs that point to it', () => {
    const wot = fixture('hardcover-series-the-wheel-of-time');
    expect(wot.map((series) => [series.id, series.canonical_id])).toEqual(expect.arrayContaining([[1097, null]]));
    expect(pickHardcoverSeries(wot)).toEqual({ state: 'linked', series: expect.objectContaining({ id: 1097 }) });
  });

  it('calls two real series with the same name ambiguous, never breaking the tie on size', () => {
    const [one] = fixture('hardcover-series-the-wheel-of-time').filter((series) => series.id === 1097);
    const other = { ...one!, id: 99, books_count: 3 };
    expect(pickHardcoverSeries([one!, other])).toEqual({ state: 'ambiguous', candidates: [1097, 99] });
  });

  it('finds nothing when no series came back', () => {
    expect(pickHardcoverSeries([])).toEqual({ state: 'not_found' });
  });
});

describe('toCatalogEntries on The Wheel of Time (written by hand from the 2026-12-18 capture)', () => {
  const series = fixture('hardcover-series-the-wheel-of-time').find((candidate) => candidate.id === 1097)!;
  const entries = toCatalogEntries(series, TODAY);
  const byKind = (kind: string) => entries.filter((entry) => entry.kind === kind).map((entry) => `${entry.position} ${entry.title}`);

  it('keeps the fourteen main books, one each, by their own records', () => {
    expect(byKind('main')).toEqual([
      '1 The Eye of the World',
      '2 The Great Hunt',
      '3 The Dragon Reborn',
      '4 The Shadow Rising',
      '5 The Fires Of Heaven',
      '6 Lord of Chaos',
      '7 A Crown of Swords',
      '8 The Path of Daggers',
      "9 Winter's Heart",
      '10 Crossroads of Twilight',
      '11 Knife of Dreams',
      '12 The Gathering Storm',
      '13 Towers of Midnight',
      '14 A Memory of Light',
    ]);
    expect(byKind('main')).toHaveLength(series.primary_books_count!);
  });

  it('reads what comes before book 1 as prequels and the half-numbered books as novellas (design 21, 3.2)', () => {
    expect(byKind('prequel')).toEqual(['0 New Spring', '0.9 Earlier-Ravens']);
    expect(byKind('novella')).toEqual(["8.9 Snow: The Prologue to Winter's Heart", '9.9 Glimmers: Prologue to Crossroads of Twilight']);
  });

  it('keeps box sets apart, so they are never offered as a missing book', () => {
    expect(byKind('compilation')).toHaveLength(15);
    expect(byKind('compilation')).toContain('0 The Complete Wheel of Time');
  });

  it('drops translations, editions and split parts of other records, and reads a book with no number as a companion', () => {
    expect(entries).toHaveLength(34);
    expect(byKind('companion')).toEqual(["null L'oeil du monde"]);
  });

  it('dates each book, and every one of them is out', () => {
    const eye = entries.find((entry) => entry.title === 'The Eye of the World')!;
    expect(eye).toMatchObject({ providerBookId: expect.any(String), releaseDate: '1990-01-01', releasePrecision: 'year', released: true });
    expect(entries.filter((entry) => entry.kind === 'main').every((entry) => entry.released)).toBe(true);
  });
});

describe('what a request and a cover need from a Hardcover book', () => {
  const [series] = fixture('hardcover-series-the-wheel-of-time').filter((candidate) => candidate.id === 1097);
  const eye = series!.book_series.find((row) => row.book.title === 'The Eye of the World')!;
  const read = (book: Partial<HardcoverSeriesAnswer['book_series'][number]['book']>) =>
    toCatalogEntries({ ...series!, book_series: [{ ...eye, book: { ...eye.book, ...book } }] }, TODAY)[0];

  it('keeps the writers without narrators, the cover and each ISBN-13 once', () => {
    const entry = read({
      image: { url: 'https://assets.hardcover.app/eye.jpg' },
      contributions: [
        { contribution: null, author: { id: 1, name: 'Robert Jordan' } },
        { contribution: 'Narrator', author: { id: 2, name: 'Kate Reading' } },
      ],
      default_ebook_edition: { isbn_13: '9780312850098' },
      default_physical_edition: { isbn_13: '9780312850098' },
    });
    expect(entry).toMatchObject({
      authors: ['Robert Jordan'],
      coverUrl: 'https://assets.hardcover.app/eye.jpg',
      isbn13s: ['9780312850098'],
    });
  });

  it('leaves them empty when Hardcover has none, and drops an ISBN that is not thirteen digits', () => {
    expect(read({ image: null, contributions: [], default_ebook_edition: null, default_physical_edition: { isbn_13: 'n/a' } })).toMatchObject({
      authors: [],
      coverUrl: null,
      isbn13s: [],
    });
  });
});

describe('a book Hardcover lists twice in one series', () => {
  it('is kept once, at its first position', () => {
    const [series] = fixture('hardcover-series-the-wheel-of-time').filter((candidate) => candidate.id === 1097);
    const eye = series!.book_series.find((row) => row.book.title === 'The Eye of the World')!;
    const entries = toCatalogEntries({ ...series!, book_series: [eye, { ...eye, position: 2 }] }, TODAY);
    expect(entries.map((entry) => entry.position)).toEqual(['1']);
  });
});

describe('releasePrecisionOf', () => {
  it.each([
    ['2027-03-12', 'day'],
    ['2027-03-01', 'month'],
    ['2027-01-01', 'year'],
    [null, 'none'],
  ] as const)('reads %s as %s', (date, precision) => {
    expect(releasePrecisionOf(date)).toBe(precision);
  });
});

describe('toCatalogEntries on The Stormlight Archive (written by hand from the 2026-12-18 capture)', () => {
  const series = fixture('hardcover-series-the-stormlight-archive').find((candidate) => candidate.canonical_id === null)!;
  const entries = toCatalogEntries(series, TODAY);
  const titles = (kind: string, released?: boolean) =>
    entries
      .filter((entry) => entry.kind === kind && (released === undefined || entry.released === released))
      .map((entry) => `${entry.position} ${entry.title}`);

  it('keeps five books out and five announced, each dated to its year', () => {
    expect(titles('main', true)).toEqual(['1 The Way of Kings', '2 Words of Radiance', '3 Oathbringer', '4 Rhythm of War', '5 Wind and Truth']);
    expect(titles('main', false)).toEqual([
      '6 Untitled Stormlight Archive #6',
      '7 Untitled Stormlight Archive #7',
      '8 Untitled Stormlight Archive #8',
      '9 Untitled Stormlight Archive #9',
      '10 Untitled Stormlight Archive #10',
    ]);
  });

  it('reads the half-numbered books as novellas, Horneater still to come', () => {
    expect(titles('novella')).toEqual(['2.1 Elsecaller and King Lopen the First of Alethkar', '2.5 Edgedancer', '3.5 Dawnshard', '4.5 Horneater']);
    expect(entries.find((entry) => entry.title === 'Horneater')).toMatchObject({
      releaseDate: '2027-12-01',
      releasePrecision: 'month',
      released: false,
    });
  });

  it('keeps the early draft before book 1, five box sets and the companion apart', () => {
    expect(titles('prequel')).toEqual(['0.1 The Way of Kings Prime']);
    expect(titles('compilation')).toHaveLength(5);
    expect(titles('companion')).toHaveLength(1);
    expect(entries).toHaveLength(21);
  });
});
