import { createsReadingOrderCycle, readingMarkers, resolveReadingOrder } from './reading-order.utils';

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

  it('treats "00" and "0" as one position, and keeps "3.10" apart from "3.1"', () => {
    expect(
      resolveReadingOrder([
        { position: '00', readAfter: '010' },
        { position: '3.10', readAfter: '3.1' },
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
  const line = (...rows: [string | null, string | null][]) => rows.map(([position, status], i) => ({ bookId: i + 1, seriesIndex: position, status }));

  it('marks the furthest book read or in progress, and next the first unread, even behind a gap she left', () => {
    expect(readingMarkers(line(['1', 'read'], ['2', null], ['3', 'read'], ['4', null]))).toEqual({
      here: { bookId: 3, position: '3' },
      next: { bookId: 2, position: '2' },
    });
  });

  it('keeps the book in progress as next, where she is', () => {
    expect(readingMarkers(line(['1', 'read'], ['2', 'reading'], ['3', null]))).toEqual({
      here: { bookId: 2, position: '2' },
      next: { bookId: 2, position: '2' },
    });
  });

  it('counts two copies of one book as one, read when either is', () => {
    expect(readingMarkers(line(['1', 'read'], ['2', 'read'], ['2', null], ['3', null]))).toEqual({
      here: { bookId: 2, position: '2' },
      next: { bookId: 4, position: '3' },
    });
  });

  it('starts at the first book when nothing is read, and has no next once all are', () => {
    expect(readingMarkers(line(['1', null], ['2', null]))).toEqual({ here: null, next: { bookId: 1, position: '1' } });
    expect(readingMarkers(line(['1', 'read'], ['2', 'read']))).toEqual({ here: { bookId: 2, position: '2' }, next: null });
  });
});
