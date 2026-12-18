import {
  canonicalSeriesIndex,
  compareSeriesIndices,
  isReadingOrderFinished,
  isReadingOrderInProgress,
  seriesUnitClass,
  type SeriesIndex,
  type SeriesReadingOrderMove,
} from '@bookorbit/types';

/**
 * Where a moved position reads: after `root` (a position still in series order, or the start when
 * null), `ordinal` places among every book behind that root, a chain read to its end before the next
 * book moved behind the same one, so "0 after 10, 0.5 after 0, 0.7 after 10" reads 10, 0, 0.5, 0.7.
 */
export interface ResolvedReadingMove {
  position: SeriesIndex;
  root: SeriesIndex | null;
  ordinal: number;
}

function canonicalMoves(moves: readonly SeriesReadingOrderMove[]): Map<SeriesIndex, SeriesIndex | null> {
  const byPosition = new Map<SeriesIndex, SeriesIndex | null>();
  for (const move of moves) {
    const position = canonicalSeriesIndex(move.position);
    if (position === null) continue;
    byPosition.set(position, move.readAfter === null ? null : canonicalSeriesIndex(move.readAfter));
  }
  return byPosition;
}

/** The position a move ends up behind, or undefined when it is caught in a loop or leads into one. */
function rootOf(byPosition: Map<SeriesIndex, SeriesIndex | null>, position: SeriesIndex): SeriesIndex | null | undefined {
  const seen = new Set<SeriesIndex>([position]);
  let anchor = byPosition.get(position) ?? null;
  while (anchor !== null && byPosition.has(anchor)) {
    if (seen.has(anchor)) return undefined;
    seen.add(anchor);
    anchor = byPosition.get(anchor) ?? null;
  }
  return anchor;
}

/** Each move with the book it ends up behind. A move caught in a loop, or leading into one, is left out. */
export function resolveReadingOrder(moves: readonly SeriesReadingOrderMove[]): ResolvedReadingMove[] {
  const byPosition = canonicalMoves(moves);
  const roots = new Map<SeriesIndex, SeriesIndex | null>();
  for (const position of byPosition.keys()) {
    const root = rootOf(byPosition, position);
    if (root !== undefined) roots.set(position, root);
  }
  const behind = new Map<SeriesIndex | null, SeriesIndex[]>();
  for (const position of roots.keys()) {
    const anchor = byPosition.get(position) ?? null;
    behind.set(anchor, [...(behind.get(anchor) ?? []), position]);
  }
  const resolved: ResolvedReadingMove[] = [];
  const walk = (anchor: SeriesIndex, root: SeriesIndex | null, next: { ordinal: number }) => {
    for (const position of [...(behind.get(anchor) ?? [])].sort(compareSeriesIndices)) {
      resolved.push({ position, root, ordinal: next.ordinal++ });
      walk(position, root, next);
    }
  };
  for (const [anchor, positions] of behind) {
    if (anchor !== null && roots.has(anchor)) continue;
    const next = { ordinal: 1 };
    for (const position of [...positions].sort(compareSeriesIndices)) {
      resolved.push({ position, root: anchor, ordinal: next.ordinal++ });
      walk(position, anchor, next);
    }
  }
  return resolved;
}

/** Whether reading `position` after `readAfter` would make a book wait on itself. */
export function createsReadingOrderCycle(moves: readonly SeriesReadingOrderMove[], position: SeriesIndex, readAfter: SeriesIndex | null): boolean {
  const target = canonicalSeriesIndex(position);
  const byPosition = canonicalMoves(moves);
  let anchor = readAfter === null ? null : canonicalSeriesIndex(readAfter);
  const seen = new Set<SeriesIndex>();
  while (anchor !== null) {
    if (anchor === target) return true;
    if (seen.has(anchor) || !byPosition.has(anchor)) return false;
    seen.add(anchor);
    anchor = byPosition.get(anchor) ?? null;
  }
  return false;
}

type LineBook = { bookId: number; seriesIndex: string | null; unit: string | null; volumeIndex: string | null; status: string | null };

function progressOf(status: string | null): number {
  if (isReadingOrderFinished(status)) return 2;
  return isReadingOrderInProgress(status) ? 1 : 0;
}

/** The book a copy stands for: chapters and volumes apart, chapters by run, a book with no number on its own. */
function copyKey(book: LineBook): string {
  const position = canonicalSeriesIndex(book.seriesIndex);
  if (position === null) return `book:${book.bookId}`;
  return seriesUnitClass(book.unit) === 'chapter' ? `c:${book.volumeIndex ?? ''}:${position}` : `v:${position}`;
}

/** One entry per book of a reading line: copies of one book (an ebook and its audiobook) count once, with the furthest status. */
function collapseCopies<T extends LineBook>(line: readonly T[]): T[] {
  const byKey = new Map<string, T>();
  for (const book of line) {
    const key = copyKey(book);
    const kept = byKey.get(key);
    if (!kept) byKey.set(key, book);
    else if (progressOf(book.status) > progressOf(kept.status)) byKey.set(key, { ...kept, status: book.status });
  }
  return [...byKey.values()];
}

/** A book a marker points at: its number when it is a volume, so any copy of it on the page carries the marker. */
export interface ReadingMarker {
  bookId: number;
  position: SeriesIndex | null;
}

function markerOf(book: LineBook | null | undefined): ReadingMarker | null {
  if (!book) return null;
  return { bookId: book.bookId, position: seriesUnitClass(book.unit) === 'volume' ? canonicalSeriesIndex(book.seriesIndex) : null };
}

/**
 * Where a reader stands in a line already in their reading order, given the book to open next (the
 * one in progress, else the first not finished, as the series list reads it). `here` is the book in
 * progress, else the last finished book before `next`, else the furthest finished one.
 */
export function readingMarkers<T extends LineBook>(line: readonly T[], next: T | null): { here: ReadingMarker | null; next: ReadingMarker | null } {
  const books = collapseCopies(line);
  const nextAt = next ? books.findIndex((book) => copyKey(book) === copyKey(next)) : -1;
  const before = nextAt >= 0 ? books.slice(0, nextAt) : books;
  const here =
    books.findLast((book) => progressOf(book.status) === 1) ??
    before.findLast((book) => progressOf(book.status) === 2) ??
    books.findLast((book) => progressOf(book.status) === 2);
  return { here: markerOf(here), next: markerOf(next) };
}
