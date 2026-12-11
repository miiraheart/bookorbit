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
      new Map([[2, { status: 'want_to_read' }]]),
    );
    expect(plan.changes.map((change) => [change.bookId, change.from, change.to, change.matchedBy, change.finishedAt])).toEqual([
      [1, 'unread', 'read', 'goodreads_id', '2025-03-01'],
      [2, 'want_to_read', 'read', 'goodreads_id', '2025-03-01'],
      [3, 'unread', 'reading', 'isbn13', null],
      [7, 'unread', 'read', 'goodreads_id', null],
    ]);
    expect(plan.matched).toBe(3);
  });

  it('never replaces a status a person set: read stays, abandoned stays, reading only rises to read', () => {
    const plan = planReadBackfill(
      [
        item({ goodreadsId: 'a' }),
        item({ goodreadsId: 'b' }),
        item({ goodreadsId: 'c', shelves: ['currently-reading'] }),
        item({ goodreadsId: 'd' }),
      ],
      [
        { bookId: 1, title: null, goodreadsId: 'a', isbn13: null },
        { bookId: 2, title: null, goodreadsId: 'b', isbn13: null },
        { bookId: 3, title: null, goodreadsId: 'c', isbn13: null },
        { bookId: 4, title: null, goodreadsId: 'd', isbn13: null },
      ],
      new Map([
        [1, { status: 'read' }],
        [2, { status: 'abandoned' }],
        [3, { status: 'reading' }],
        [4, { status: 'reading' }],
      ]),
    );
    expect(plan.changes.map((change) => [change.bookId, change.to])).toEqual([[4, 'read']]);
    expect(plan.unchanged).toBe(3);
  });

  it('counts a shelved book with no library copy as unmatched', () => {
    expect(planReadBackfill([item({ goodreadsId: 'zz' })], [], new Map()).unmatched).toBe(1);
  });
});
