import type { DiscoverBasis, DiscoverMovement } from '@bookorbit/types';

import type { ChartSnapshotRow } from './discover-history.repository';
import { DISCOVER_HISTORY } from './discover-sources.config';

export interface RankedId {
  itemId: number;
  rank: number;
  movement: DiscoverMovement | null;
}

export interface Ranking {
  ids: RankedId[];
  basis: DiscoverBasis;
  /** The date the arrows compare with, null when there is nothing to compare with. */
  comparedWith: string | null;
}

/** `YYYY-MM-DD` shifted by whole days, in UTC so no time zone moves the date. */
export function shiftDate(date: string, days: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** A chart night's points: the top of a 50-book chart scores 50, its last place 1. */
function points(rank: number): number {
  return Math.max(1, 51 - rank);
}

/** Several feeds read as one chart (thriller and mystery for one tab): best place first, each book once. */
export function mergeChart(rows: readonly { itemId: number; rank: number; feedKey: string }[]): number[] {
  const sorted = [...rows].sort((a, b) => a.rank - b.rank || a.feedKey.localeCompare(b.feedKey));
  return [...new Set(sorted.map((row) => row.itemId))];
}

/** The latest kept night on or before `date` for these rows, or null. */
export function nightOnOrBefore(rows: readonly ChartSnapshotRow[], date: string): string | null {
  let best: string | null = null;
  for (const row of rows) if (row.chartDate <= date && (best === null || row.chartDate > best)) best = row.chartDate;
  return best;
}

/** Up, down or same against an earlier order; new when the book was not in it. No earlier order, no arrows. */
export function movements(current: readonly number[], previous: readonly number[] | null): (DiscoverMovement | null)[] {
  if (!previous) return current.map(() => null);
  const before = new Map(previous.map((itemId, index) => [itemId, index]));
  return current.map((itemId, index) => {
    const was = before.get(itemId);
    if (was === undefined) return 'new';
    return was > index ? 'up' : was < index ? 'down' : 'same';
  });
}

/** A chart as it stands, with arrows against the kept night `offsetDays` earlier. */
export function chartRanking(
  currentIds: readonly number[],
  history: readonly ChartSnapshotRow[],
  today: string,
  offsetDays: number,
  basis: DiscoverBasis,
  limit: number,
): Ranking {
  const shown = currentIds.slice(0, limit);
  const night = nightOnOrBefore(history, shiftDate(today, -offsetDays));
  const previous = night ? mergeChart(history.filter((row) => row.chartDate === night)) : null;
  const arrows = movements(shown, previous);
  return { ids: shown.map((itemId, index) => ({ itemId, rank: index + 1, movement: arrows[index] })), basis, comparedWith: night };
}

/** Points over the nights in `[from, to]`, best first; a tie goes to the book more people rated. */
export function standing(
  history: readonly ChartSnapshotRow[],
  from: string,
  to: string,
  ratingsCount: (itemId: number) => number,
): { ids: number[]; nights: number; firstNight: string | null } {
  const scores = new Map<number, number>();
  const nights = new Set<string>();
  for (const row of history) {
    if (row.chartDate < from || row.chartDate > to) continue;
    nights.add(row.chartDate);
    scores.set(row.itemId, (scores.get(row.itemId) ?? 0) + points(row.rank));
  }
  const ids = [...scores.keys()].sort((a, b) => scores.get(b)! - scores.get(a)! || ratingsCount(b) - ratingsCount(a) || a - b);
  return { ids, nights: nights.size, firstNight: [...nights].sort()[0] ?? null };
}

/**
 * A genre's top books of the last 30 or 365 days, from its kept weekly charts, once enough nights
 * exist; null before that, so the caller seeds the shelf instead. Arrows compare with the same
 * standing one month earlier, when that earlier window has enough nights too.
 */
export function historyStanding(
  history: readonly ChartSnapshotRow[],
  today: string,
  period: 'month' | 'year',
  ratingsCount: (itemId: number) => number,
  limit: number,
): Ranking | null {
  const days = period === 'month' ? DISCOVER_HISTORY.monthDays : DISCOVER_HISTORY.yearDays;
  const minNights = period === 'month' ? DISCOVER_HISTORY.monthMinNights : DISCOVER_HISTORY.yearMinNights;
  const now = standing(history, shiftDate(today, -(days - 1)), today, ratingsCount);
  if (now.nights < minNights) return null;
  const earlierEnd = shiftDate(today, -DISCOVER_HISTORY.monthDays);
  const earlier = standing(history, shiftDate(earlierEnd, -(days - 1)), earlierEnd, ratingsCount);
  const shown = now.ids.slice(0, limit);
  const arrows = movements(shown, earlier.nights >= minNights ? earlier.ids : null);
  return {
    ids: shown.map((itemId, index) => ({ itemId, rank: index + 1, movement: arrows[index] })),
    basis: { key: 'nightly', params: { nights: now.nights, since: now.firstNight ?? today } },
    comparedWith: earlier.nights >= minNights ? earlierEnd : null,
  };
}
