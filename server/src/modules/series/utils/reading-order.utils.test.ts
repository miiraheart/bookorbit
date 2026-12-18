import { createsReadingOrderCycle, readingMarkers, resolveReadingOrder } from './reading-order.utils';

describe('resolveReadingOrder', () => {
  it('reads a moved book right after the book it is moved behind', () => {
    expect(resolveReadingOrder([{ position: '0', readAfter: '10' }])).toEqual([{ position: '0', root: '10', depth: 1 }]);
  });

  it('puts a book moved to the start before every other', () => {
    expect(resolveReadingOrder([{ position: '5', readAfter: null }])).toEqual([{ position: '5', root: null, depth: 1 }]);
  });

  it('follows a chain to the first book still in series order', () => {
    expect(
      resolveReadingOrder([
        { position: '0', readAfter: '10' },
        { position: '0.5', readAfter: '0' },
      ]),
    ).toEqual([
      { position: '0', root: '10', depth: 1 },
      { position: '0.5', root: '10', depth: 2 },
    ]);
  });

  it('treats "00" and "0" as one position, and keeps "3.10" apart from "3.1"', () => {
    expect(
      resolveReadingOrder([
        { position: '00', readAfter: '010' },
        { position: '3.10', readAfter: '3.1' },
      ]),
    ).toEqual([
      { position: '0', root: '10', depth: 1 },
      { position: '3.10', root: '3.1', depth: 1 },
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
    ).toEqual([{ position: '0', root: '10', depth: 1 }]);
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
  const line = (...statuses: (string | null)[]) => statuses.map((status, i) => ({ bookId: i + 1, status }));

  it('marks the furthest book read or in progress, and the first unread after it', () => {
    expect(readingMarkers(line('read', 'read', null, 'read', null, null))).toEqual({
      here: { bookId: 4, status: 'read' },
      next: { bookId: 5, status: null },
    });
  });

  it('points to the book after the one in progress, which stays where she is', () => {
    expect(readingMarkers(line('read', 'reading', null))).toEqual({ here: { bookId: 2, status: 'reading' }, next: { bookId: 3, status: null } });
  });

  it('starts at the first unread book when nothing is read yet', () => {
    expect(readingMarkers(line(null, null))).toEqual({ here: null, next: { bookId: 1, status: null } });
  });

  it('has no next once everything after her is read', () => {
    expect(readingMarkers(line('read', 'read'))).toEqual({ here: { bookId: 2, status: 'read' }, next: null });
  });
});
