import { canonicalSeriesIndex, compareSeriesIndices, type SeriesIndex, type SeriesReadingOrderMove } from '@bookorbit/types';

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

const STATUS_RANK: Record<string, number> = { read: 2, reading: 1 };

/** One book of a reading line: copies of one position (an ebook and its audiobook) count as one, read when either is. */
function collapseCopies<T extends { bookId: number; seriesIndex: string | null; status: string | null }>(line: readonly T[]): T[] {
  const collapsed: T[] = [];
  for (const book of line) {
    const last = collapsed.at(-1);
    const position = canonicalSeriesIndex(book.seriesIndex);
    if (last && position !== null && canonicalSeriesIndex(last.seriesIndex) === position) {
      if ((STATUS_RANK[book.status ?? ''] ?? 0) > (STATUS_RANK[last.status ?? ''] ?? 0))
        collapsed[collapsed.length - 1] = { ...last, status: book.status };
      continue;
    }
    collapsed.push(book);
  }
  return collapsed;
}

/** A book a marker points at: its position when it has one, so any copy of it on the page carries the marker. */
export interface ReadingMarker {
  bookId: number;
  position: SeriesIndex | null;
}

/**
 * Where a reader stands in a line already in their reading order. `here` is the furthest book read or
 * in progress; `next` is the one to open: the book in progress, else the first not yet read. The same
 * rule as the series ladder's next volume, so the list and the page agree.
 */
export function readingMarkers<T extends { bookId: number; seriesIndex: string | null; status: string | null }>(
  line: readonly T[],
): { here: ReadingMarker | null; next: ReadingMarker | null } {
  const books = collapseCopies(line);
  const marker = (book: T | undefined): ReadingMarker | null =>
    book ? { bookId: book.bookId, position: canonicalSeriesIndex(book.seriesIndex) } : null;
  const here = books.findLast((book) => book.status === 'read' || book.status === 'reading');
  const next = books.find((book) => book.status === 'reading') ?? books.find((book) => book.status !== 'read');
  return { here: marker(here), next: marker(next) };
}
