import { compareSeriesIndices, type SeriesCatalogEntryView, type SeriesCatalogSummary } from '@bookorbit/types';

import { isReleased } from './hardcover-catalog';
import type { OwnedCopy, SeriesOwnership } from './series-ownership';

/** A place in the full series, before the cards of its page are read. */
export type TimelineSlot =
  | { kind: 'owned'; entry: SeriesCatalogEntryView; copies: OwnedCopy[] }
  | { kind: 'check'; entry: SeriesCatalogEntryView; bookIds: number[] }
  | { kind: 'missing' | 'upcoming'; entry: SeriesCatalogEntryView }
  | { kind: 'extra'; bookId: number };

export type TimelineCounts = Pick<SeriesCatalogSummary, 'total' | 'owned' | 'missing' | 'toCheck' | 'upcoming' | 'hidden'>;

/** A book with its own place, not a box set, another edition or an unnumbered record. */
export function isNumberedBook(entry: SeriesCatalogEntryView): boolean {
  return groupOf(entry) === 'numbered';
}

type EntrySlot = Exclude<TimelineSlot, { kind: 'extra' }>;

/**
 * The full series in its own order: numbered books, unnumbered records, box sets, then the reader's
 * books the provider does not list. The counts come from the same slots the page shows, so the line
 * above the list can never disagree with it.
 */
export function buildSeriesTimeline(input: {
  entries: readonly SeriesCatalogEntryView[];
  ownership: SeriesOwnership;
  extraBookIds: readonly number[];
  /** Box sets, other editions and unnumbered records too, owned or not. */
  all: boolean;
  today: Date;
}): { slots: TimelineSlot[]; counts: TimelineCounts } {
  const every = [...input.entries].sort(compareEntries).map((entry) => slotOf(entry, input.ownership, input.today));
  const isAside = (slot: EntrySlot) => slot.kind !== 'owned' && !isNumberedBook(slot.entry);
  const mainOut = every.filter((slot) => slot.entry.kind === 'main' && isOut(slot.entry, input.today));
  const countOf = (kind: EntrySlot['kind']) => mainOut.filter((slot) => slot.kind === kind).length;
  const hidden = every.filter(isAside);
  const listed = input.all ? every : every.filter((slot) => !isAside(slot));
  const offered = new Set(listed.flatMap((slot) => (slot.kind === 'check' ? slot.bookIds : [])));

  return {
    slots: [...listed, ...input.extraBookIds.filter((bookId) => !offered.has(bookId)).map((bookId) => ({ kind: 'extra' as const, bookId }))],
    counts: {
      total: mainOut.length,
      owned: countOf('owned'),
      missing: countOf('missing'),
      toCheck: countOf('check'),
      upcoming: every.filter((slot) => slot.kind !== 'owned' && !isOut(slot.entry, input.today) && !isAside(slot)).length,
      hidden: hidden.length,
    },
  };
}

function isOut(entry: SeriesCatalogEntryView, today: Date): boolean {
  return isReleased(entry.releaseDate, entry.releasePrecision, today);
}

function slotOf(entry: SeriesCatalogEntryView, ownership: SeriesOwnership, today: Date): EntrySlot {
  const copies = ownership.copies.get(entry.id);
  if (copies?.length) return { kind: 'owned', entry, copies };
  const bookIds = ownership.doubts.get(entry.id);
  if (bookIds?.length) return { kind: 'check', entry, bookIds };
  return { kind: isOut(entry, today) ? 'missing' : 'upcoming', entry };
}

const GROUPS = ['numbered', 'unnumbered', 'compilation'] as const;

function groupOf(entry: SeriesCatalogEntryView): (typeof GROUPS)[number] {
  if (entry.kind === 'compilation') return 'compilation';
  return entry.position === null || entry.kind === 'edition' ? 'unnumbered' : 'numbered';
}

function compareEntries(a: SeriesCatalogEntryView, b: SeriesCatalogEntryView): number {
  const byGroup = GROUPS.indexOf(groupOf(a)) - GROUPS.indexOf(groupOf(b));
  if (byGroup !== 0) return byGroup;
  if (a.position !== null && b.position !== null) return compareSeriesIndices(a.position, b.position) || a.id - b.id;
  if (a.position !== b.position) return a.position === null ? 1 : -1;
  return a.id - b.id;
}
