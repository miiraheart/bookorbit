import { canonicalSeriesIndex, type SeriesIndex, type SeriesReadingOrderMove } from '@bookorbit/types';

/**
 * Where a moved position reads: right after `root` (a position still in series order, or the start
 * when null), `depth` steps down a chain of moves, so "0 after 10, then 0.5 after 0" reads 10, 0, 0.5.
 */
export interface ResolvedReadingMove {
  position: SeriesIndex;
  root: SeriesIndex | null;
  depth: number;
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

/** Each move with the book it ends up behind. A move caught in a loop, or leading into one, is left out. */
export function resolveReadingOrder(moves: readonly SeriesReadingOrderMove[]): ResolvedReadingMove[] {
  const byPosition = canonicalMoves(moves);
  const resolved: ResolvedReadingMove[] = [];
  for (const position of byPosition.keys()) {
    const seen = new Set<SeriesIndex>([position]);
    let anchor = byPosition.get(position) ?? null;
    let depth = 1;
    while (anchor !== null && byPosition.has(anchor)) {
      if (seen.has(anchor)) break;
      seen.add(anchor);
      anchor = byPosition.get(anchor) ?? null;
      depth++;
    }
    if (anchor !== null && seen.has(anchor)) continue;
    resolved.push({ position, root: anchor, depth });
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

/**
 * Where a reader stands in a line already in their reading order: `here` is the furthest book read
 * or in progress, `next` the first book after it not yet read (the first unread one when nothing is).
 */
export function readingMarkers<T extends { status: string | null }>(line: readonly T[]): { here: T | null; next: T | null } {
  let hereAt = -1;
  line.forEach((book, at) => {
    if (book.status === 'read' || book.status === 'reading') hereAt = at;
  });
  const next = line.slice(hereAt + 1).find((book) => book.status !== 'read') ?? null;
  return { here: hereAt >= 0 ? line[hereAt] : null, next };
}
