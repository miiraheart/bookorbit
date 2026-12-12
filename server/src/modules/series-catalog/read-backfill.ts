import type { ReadBackfillChange } from '@bookorbit/types';

import type { LibraryBookRef } from './read-backfill.repository';

export interface ShelfItem {
  goodreadsId: string | null;
  isbn13: string | null;
  title: string;
  shelves: string[];
  readAt: string | null;
  bookIds: number[];
}

/** The Goodreads shelf a status comes from, read first since it says more. */
export function shelfTarget(shelves: string[]): { shelf: 'read' | 'currently-reading'; to: 'read' | 'reading' } | null {
  if (shelves.includes('read')) return { shelf: 'read', to: 'read' };
  if (shelves.includes('currently-reading')) return { shelf: 'currently-reading', to: 'reading' };
  return null;
}

/** A shelf only moves a copy that is unread and was not set by hand: Mira's rule, unread to read or reading, nothing else. */
function raisable(current: { status: string; source?: string } | undefined): boolean {
  if (!current) return true;
  return current.status === 'unread' && current.source !== 'manual';
}

/**
 * What the read backfill would change, book by book: each library copy of a shelved book (same
 * Goodreads id or ISBN, or a copy the shelf already linked) moves to read or reading when it holds
 * nothing stronger. A book that is both read and reading on the shelves counts as read.
 */
export function planReadBackfill(
  items: ShelfItem[],
  books: LibraryBookRef[],
  statuses: Map<number, { status: string; source?: string }>,
): { changes: ReadBackfillChange[]; matched: number; unchanged: number; unmatched: number } {
  const changes = new Map<number, ReadBackfillChange>();
  let matched = 0;
  let unchanged = 0;
  let unmatched = 0;
  for (const item of items) {
    const target = shelfTarget(item.shelves);
    if (!target) continue;
    const copies = new Map<number, { book: LibraryBookRef | null; matchedBy: ReadBackfillChange['matchedBy'] }>();
    for (const book of books) {
      if (item.goodreadsId && book.goodreadsId === item.goodreadsId) copies.set(book.bookId, { book, matchedBy: 'goodreads_id' });
      else if (item.isbn13 && book.isbn13 === item.isbn13 && !copies.has(book.bookId)) copies.set(book.bookId, { book, matchedBy: 'isbn13' });
    }
    for (const bookId of item.bookIds) {
      if (!copies.has(bookId)) copies.set(bookId, { book: books.find((book) => book.bookId === bookId) ?? null, matchedBy: 'goodreads_id' });
    }
    if (copies.size === 0) {
      unmatched += 1;
      continue;
    }
    matched += 1;
    for (const [bookId, { book, matchedBy }] of copies) {
      const current = statuses.get(bookId)?.status ?? 'unread';
      const earlier = changes.get(bookId);
      if (earlier && earlier.to === 'read') continue;
      if (!raisable(statuses.get(bookId))) {
        unchanged += 1;
        continue;
      }
      changes.set(bookId, {
        bookId,
        title: book?.title ?? item.title,
        goodreadsShelf: target.shelf,
        from: current,
        to: target.to,
        finishedAt: target.to === 'read' ? (item.readAt ?? null) : null,
        matchedBy,
      });
    }
  }
  return { changes: [...changes.values()], matched, unchanged, unmatched };
}
