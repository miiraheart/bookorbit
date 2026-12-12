import { planReadBackfill, shelfTarget, type ShelfItem } from './read-backfill';

const item = (fields: Partial<ShelfItem>): ShelfItem => ({
  goodreadsId: null,
  isbn13: null,
  title: 'Book',
  shelves: ['read'],
  readAt: null,
  bookIds: [],
  ...fields,
});

describe('read backfill', () => {
  it('reads "read" over "currently-reading" and ignores other shelves', () => {
    expect(shelfTarget(['currently-reading', 'read'])).toEqual({ shelf: 'read', to: 'read' });
    expect(shelfTarget(['currently-reading'])).toEqual({ shelf: 'currently-reading', to: 'reading' });
    expect(shelfTarget(['to-read'])).toBeNull();
  });

  it('raises every library copy of a shelved book, by Goodreads id, ISBN or the copies the shelf linked', () => {
    const plan = planReadBackfill(
      [
        item({ goodreadsId: 'g1', readAt: '2025-03-01', title: 'Circe' }),
        item({ isbn13: '978', shelves: ['currently-reading'] }),
        item({ bookIds: [7] }),
      ],
      [
        { bookId: 1, title: 'Circe', goodreadsId: 'g1', isbn13: null },
        { bookId: 2, title: 'Circe (audio)', goodreadsId: 'g1', isbn13: null },
        { bookId: 3, title: 'Dune', goodreadsId: null, isbn13: '978' },
      ],
      new Map([[2, { status: 'unread', source: 'auto' }]]),
    );
    expect(plan.changes.map((change) => [change.bookId, change.from, change.to, change.matchedBy, change.finishedAt])).toEqual([
      [1, 'unread', 'read', 'goodreads_id', '2025-03-01'],
      [2, 'unread', 'read', 'goodreads_id', '2025-03-01'],
      [3, 'unread', 'reading', 'isbn13', null],
      [7, 'unread', 'read', 'goodreads_id', null],
    ]);
    expect(plan.matched).toBe(3);
  });

  it('moves only unread copies nobody set by hand: read, abandoned, reading and a hand-set unread all stay', () => {
    const plan = planReadBackfill(
      [
        item({ goodreadsId: 'a' }),
        item({ goodreadsId: 'b' }),
        item({ goodreadsId: 'c', shelves: ['currently-reading'] }),
        item({ goodreadsId: 'd' }),
        item({ goodreadsId: 'e' }),
        item({ goodreadsId: 'f' }),
      ],
      [
        { bookId: 1, title: null, goodreadsId: 'a', isbn13: null },
        { bookId: 2, title: null, goodreadsId: 'b', isbn13: null },
        { bookId: 3, title: null, goodreadsId: 'c', isbn13: null },
        { bookId: 4, title: null, goodreadsId: 'd', isbn13: null },
        { bookId: 5, title: null, goodreadsId: 'e', isbn13: null },
        { bookId: 6, title: null, goodreadsId: 'f', isbn13: null },
      ],
      new Map([
        [1, { status: 'read' }],
        [2, { status: 'abandoned' }],
        [3, { status: 'reading' }],
        [4, { status: 'reading' }],
        [5, { status: 'unread', source: 'manual' }],
        [6, { status: 'unread', source: 'auto' }],
      ]),
    );
    expect(plan.changes.map((change) => [change.bookId, change.from, change.to])).toEqual([[6, 'unread', 'read']]);
    expect(plan.unchanged).toBe(5);
  });

  it('counts a shelved book with no library copy as unmatched', () => {
    expect(planReadBackfill([item({ goodreadsId: 'zz' })], [], new Map()).unmatched).toBe(1);
  });
});
