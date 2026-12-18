import { canonicalSeriesIndex, type SeriesIndex } from "./series-index";

/** One position moved in a reader's own order: read after `readAfter`, or before everything when it is null. */
export type SeriesReadingOrderMove = { position: SeriesIndex; readAfter: SeriesIndex | null };

/** The value of `readAfter` that moves a book to the start of the series. */
export const SERIES_READ_FIRST = "first";

/**
 * Body of `PUT /series/:id/reading-order`. `readAfter` names the position to read the book after, or
 * {@link SERIES_READ_FIRST}; null puts the book back in series order.
 */
export type SetSeriesReadingOrderPayload = {
  position: SeriesIndex;
  readAfter: SeriesIndex | typeof SERIES_READ_FIRST | null;
};

/**
 * A book a marker points at. A card matches it by `position` when there is one, so every copy of that
 * book (an ebook and its audiobook) carries the marker; by `bookId` for a book with no number.
 */
export type SeriesReadingMarker = { bookId: number; position: SeriesIndex | null };

/** A reader's order for one series, and where they stand in it. Moves apply to volumes, never to chapters. */
export type SeriesReadingOrderState = {
  moves: SeriesReadingOrderMove[];
  /** The furthest book in this order that is read or in progress. */
  here: SeriesReadingMarker | null;
  /** The book to open next in this order: the one in progress, else the first not yet read. */
  next: SeriesReadingMarker | null;
};

/** Statuses a reading order counts as behind the reader: never "Next", whatever their place. */
export const READING_ORDER_FINISHED_STATUSES = ["read", "skimmed", "abandoned"] as const;

/** Statuses a reading order counts as where the reader is now. */
export const READING_ORDER_IN_PROGRESS_STATUSES = ["reading", "rereading"] as const;

export function isReadingOrderFinished(status: string | null | undefined): boolean {
  return (READING_ORDER_FINISHED_STATUSES as readonly string[]).includes(status ?? "");
}

export function isReadingOrderInProgress(status: string | null | undefined): boolean {
  return (READING_ORDER_IN_PROGRESS_STATUSES as readonly string[]).includes(status ?? "");
}

/** Each moved position, in one spelling, with the position it is read after (null for the start). */
export function readingOrderAnchors(moves: readonly SeriesReadingOrderMove[]): Map<SeriesIndex, SeriesIndex | null> {
  const byPosition = new Map<SeriesIndex, SeriesIndex | null>();
  for (const move of moves) {
    const position = canonicalSeriesIndex(move.position);
    if (position === null) continue;
    byPosition.set(position, move.readAfter === null ? null : canonicalSeriesIndex(move.readAfter));
  }
  return byPosition;
}

/** Whether reading `position` after `readAfter` would make a book wait on itself. */
export function createsReadingOrderCycle(moves: readonly SeriesReadingOrderMove[], position: SeriesIndex, readAfter: SeriesIndex | null): boolean {
  const target = canonicalSeriesIndex(position);
  const byPosition = readingOrderAnchors(moves);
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
