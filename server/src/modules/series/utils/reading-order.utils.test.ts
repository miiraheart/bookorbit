import { createsReadingOrderCycle } from '@bookorbit/types';

import { readingMarkers, resolveReadingOrder } from './reading-order.utils';

describe('resolveReadingOrder', () => {
  it('reads a moved book right after the book it is moved behind', () => {
    expect(resolveReadingOrder([{ position: '0', readAfter: '10' }])).toEqual([{ position: '0', root: '10', ordinal: 1 }]);
  });

  it('puts a book moved to the start before every other', () => {
    expect(resolveReadingOrder([{ position: '5', readAfter: null }])).toEqual([{ position: '5', root: null, ordinal: 1 }]);
  });

  it('follows a chain to the first book still in series order', () => {
    expect(
      resolveReadingOrder([
        { position: '0', readAfter: '10' },
        { position: '0.5', readAfter: '0' },
      ]),
    ).toEqual([
      { position: '0', root: '10', ordinal: 1 },
      { position: '0.5', root: '10', ordinal: 2 },
    ]);
  });

  it('treats "00" and "0", and "3.01" and "3.1", as one position, and keeps "3.10" apart from "3.1"', () => {
    expect(
      resolveReadingOrder([
        { position: '00', readAfter: '010' },
        { position: '3.10', readAfter: '3.01' },
      ]),
    ).toEqual([
      { position: '0', root: '10', ordinal: 1 },
      { position: '3.10', root: '3.1', ordinal: 1 },
    ]);
  });

  it('falls back to series order for books caught in a loop, which two saves at once can leave behind', () => {
    expect(
      resolveReadingOrder([
        { position: '1', readAfter: '2' },
        { position: '2', readAfter: '1' },
        { position: '3', readAfter: '1' },
        { position: '0', readAfter: '10' },
      ]),
    ).toEqual([{ position: '0', root: '10', ordinal: 1 }]);
  });
});

describe('resolveReadingOrder with several books behind one', () => {
  it('reads a chain to its end before the next book moved behind the same one', () => {
    expect(
      resolveReadingOrder([
        { position: '0.7', readAfter: '10' },
        { position: '0.5', readAfter: '0' },
        { position: '0', readAfter: '10' },
      ]),
    ).toEqual(
      expect.arrayContaining([
        { position: '0', root: '10', ordinal: 1 },
        { position: '0.5', root: '10', ordinal: 2 },
        { position: '0.7', root: '10', ordinal: 3 },
      ]),
    );
  });
});

describe('createsReadingOrderCycle', () => {
  const moves = [
    { position: '0', readAfter: '10' },
    { position: '0.5', readAfter: '0' },
  ];

  it('refuses a move behind a book that is itself read after the moved one', () => {
    expect(createsReadingOrderCycle(moves, '10', '0.5')).toBe(true);
    expect(createsReadingOrderCycle(moves, '0', '0')).toBe(true);
  });

  it('allows a move that ends at a book in series order or at the start', () => {
    expect(createsReadingOrderCycle(moves, '10', '11')).toBe(false);
    expect(createsReadingOrderCycle(moves, '10', null)).toBe(false);
    expect(createsReadingOrderCycle(moves, '0', '11')).toBe(false);
  });
});

describe('readingMarkers', () => {
  type Row = { bookId: number; seriesIndex: string | null; unit: 'volume' | 'chapter' | null; volumeIndex: string | null; status: string | null };
  const line = (...rows: [string | null, string | null][]): Row[] =>
    rows.map(([position, status], i) => ({ bookId: i + 1, seriesIndex: position, unit: null, volumeIndex: null, status }));
  const nextOf = (rows: Row[], bookId: number | null) => rows.find((row) => row.bookId === bookId) ?? null;

  it('puts her at the book in progress, and next on it', () => {
    const rows = line(['1', 'read'], ['2', 'reading'], ['3', null]);
    expect(readingMarkers(rows, nextOf(rows, 2))).toEqual({ here: { bookId: 2, position: '2' }, next: { bookId: 2, position: '2' } });
  });

  it('counts a book she is reading again as where she is, not the furthest she read', () => {
    const rows = line(['1', 'read'], ['2', 'rereading'], ['3', 'read'], ['4', null]);
    expect(readingMarkers(rows, nextOf(rows, 2)).here).toEqual({ bookId: 2, position: '2' });
  });

  it('puts her at the last finished book before next, not at an unnumbered book read long ago', () => {
    const rows = line(['1', 'read'], ['2', 'read'], ['3', null], [null, 'read']);
    expect(readingMarkers(rows, nextOf(rows, 3))).toEqual({ here: { bookId: 2, position: '2' }, next: { bookId: 3, position: '3' } });
  });

  it('counts two copies of one book as one, finished when either is', () => {
    const rows = line(['1', 'read'], ['2', 'read'], ['2', null], ['3', null]);
    expect(readingMarkers(rows, nextOf(rows, 4)).here).toEqual({ bookId: 2, position: '2' });
  });

  it('puts her at the furthest finished book once nothing is left, and nowhere before she starts', () => {
    const done = line(['1', 'read'], ['2', 'skimmed']);
    expect(readingMarkers(done, null)).toEqual({ here: { bookId: 2, position: '2' }, next: null });
    const fresh = line(['1', null], ['2', null]);
    expect(readingMarkers(fresh, nextOf(fresh, 1))).toEqual({ here: null, next: { bookId: 1, position: '1' } });
  });

  it('points a chapter marker at the book itself, since chapter numbers repeat', () => {
    const rows: Row[] = [{ bookId: 9, seriesIndex: '3', unit: 'chapter', volumeIndex: '2', status: 'reading' }];
    expect(readingMarkers(rows, rows[0]!)).toEqual({ here: { bookId: 9, position: null }, next: { bookId: 9, position: null } });
  });
});
