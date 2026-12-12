import type { HardcoverSeriesRecord } from './hardcover-series.client';
import { mapSeries, parseRange } from './hardcover-series.mapper';

function row(position: number | null, details: string | null, id: number, extra: Record<string, unknown> = {}) {
  return {
    position,
    details,
    book: {
      id,
      title: `Book ${id}`,
      slug: `book-${id}`,
      release_date: null,
      image: null,
      contributions: [{ contribution: null, author: { name: 'Pierce Brown' } }],
      audio: [],
      ebook: [],
      ...extra,
    },
  };
}

function record(main: ReturnType<typeof row>[], omnibus: ReturnType<typeof row>[] = []): HardcoverSeriesRecord {
  return { id: 77, name: 'Red Rising Saga', slug: 'red-rising', is_completed: false, books_count: 9, primary_books_count: 7, main, omnibus };
}

describe('Hardcover series mapper', () => {
  it('keeps unreleased books with their dates, and audio narrators and ASIN', () => {
    const draft = mapSeries(
      record([
        row(7, '7', 7, {
          release_date: '2027-03-12',
          audio: [
            {
              asin: 'B0TEST',
              release_date: '2027-03-15T00:00:00',
              contributions: [{ contribution: 'Narrator', author: { name: 'Tim Gerard Reynolds' } }],
            },
          ],
          ebook: [{ isbn_13: '9780425285930', release_date: '2027-03-12' }],
        }),
      ]),
    );
    expect(draft.volumes[0]).toMatchObject({
      hardcoverBookId: 7,
      position: 7,
      kind: 'main',
      releaseDate: '2027-03-12',
      audioReleaseDate: '2027-03-15',
      asin: 'B0TEST',
      isbn13: '9780425285930',
      narrators: ['Tim Gerard Reynolds'],
      authors: ['Pierce Brown'],
    });
    expect(draft).toMatchObject({ hardcoverSeriesId: 77, name: 'Red Rising Saga', isCompleted: false });
  });

  it('calls a decimal position a novella, no position a companion, a compilation an omnibus with its range', () => {
    const draft = mapSeries(record([row(1, '1', 1), row(1.5, '1.5', 2), row(null, null, 3)], [row(1, '1-3', 4)]));
    expect(draft.volumes.map((volume) => [volume.hardcoverBookId, volume.kind, volume.coversFrom, volume.coversTo])).toEqual([
      [1, 'main', null, null],
      [2, 'novella', null, null],
      [3, 'companion', null, null],
      [4, 'omnibus', 1, 3],
    ]);
  });

  it('takes the kind from a label written in words, as Maigret\'s "short story"', () => {
    const draft = mapSeries(record([row(0, 'short story', 5), row(2, 'Companion guide', 6), row(3, 'Book 3', 7)]));
    expect(draft.volumes.map((volume) => [volume.hardcoverBookId, volume.kind])).toEqual([
      [5, 'novella'],
      [6, 'companion'],
      [7, 'main'],
    ]);
  });

  it('lists a book once even when it is both in the main list and a compilation row', () => {
    expect(mapSeries(record([row(1, '1', 1)], [row(1, '1-1', 1)])).volumes).toHaveLength(1);
  });

  it('reads ranges written with dashes of any kind', () => {
    expect(parseRange('1 – 3', 1)).toEqual({ from: 1, to: 3 });
    expect(parseRange('2', 2)).toEqual({ from: 2, to: 2 });
  });
});
