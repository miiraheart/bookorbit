import { compareSeriesIndices, type SeriesIndex } from '@bookorbit/types';

import type { CatalogEntryDraft } from './hardcover-catalog';

const DAY_MS = 86_400_000;
const SOON_DAYS = 30;

/** What the series row keeps of its catalogue, for the gap code and the series list. */
export interface CatalogColumns {
  lastReleasedPosition: SeriesIndex | null;
  releasedMainCount: number;
  /** Books named but not out yet: main books, prequels and novellas; box sets and companions aside. */
  announcedCount: number;
  nextReleaseDate: string | null;
}

const COUNTED = new Set(['main', 'prequel', 'novella']);

export function catalogColumns(entries: readonly CatalogEntryDraft[]): CatalogColumns {
  const released = entries.filter((entry) => entry.kind === 'main' && entry.released && entry.position !== null);
  const upcoming = entries.filter((entry) => COUNTED.has(entry.kind) && !entry.released);
  const dated = upcoming.map((entry) => entry.releaseDate).filter((date): date is string => date !== null);
  return {
    lastReleasedPosition:
      released
        .map((entry) => entry.position!)
        .sort(compareSeriesIndices)
        .at(-1) ?? null,
    releasedMainCount: released.length,
    announcedCount: upcoming.length,
    nextReleaseDate: dated.sort().at(0) ?? null,
  };
}

export type CatalogLinkState = 'linked' | 'ambiguous' | 'not_found' | 'disabled';

/**
 * When a series is read again: daily while a book is due within a month or the key is missing, weekly
 * while it is unfinished, monthly once finished or unknown to the provider. An ambiguous link waits
 * for a person.
 */
export function nextRefreshAt(input: { state: CatalogLinkState; finished: boolean; nextReleaseDate: string | null }, now: Date): Date | null {
  const inDays = (days: number) => new Date(now.getTime() + days * DAY_MS);
  if (input.state === 'ambiguous') return null;
  if (input.state === 'disabled') return inDays(1);
  if (input.state === 'not_found') return inDays(30);
  // A date already past is a year or a month that has begun: it names no day worth asking every day for.
  const wait = input.nextReleaseDate === null ? null : new Date(`${input.nextReleaseDate}T00:00:00Z`).getTime() - now.getTime();
  if (wait !== null && wait > -DAY_MS && wait <= SOON_DAYS * DAY_MS) return inDays(1);
  return inDays(input.finished ? 30 : 7);
}
