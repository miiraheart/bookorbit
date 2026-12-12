import type { DiscoverBasis, DiscoverMovement } from '@bookorbit/types';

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
  /** A month or year ranking not kept long enough yet: the nights before it starts. */
  nightsLeft?: number;
}

/** One kept night of a chart, in its order; `night` is null when no night that old is kept. */
export interface NightOrder {
  night: string | null;
  ids: number[];
}

/** A points standing over a window of kept nights, best first, as the database computed it. */
export interface Standing {
  ids: number[];
  nights: number;
  firstNight: string | null;
}

/** What a page asks the history for: one earlier night, or a standing over a window. Both are small. */
export type HistoryNeed =
  { kind: 'previous'; feedKeys: readonly string[]; onOrBefore: string } | { kind: 'standing'; feedKeys: readonly string[]; from: string; to: string };

/** The answers to a page's history needs, by `historyKey`. */
export interface ChartHistory {
  previous: ReadonlyMap<string, NightOrder>;
  standings: ReadonlyMap<string, Standing>;
}

export const EMPTY_HISTORY: ChartHistory = { previous: new Map(), standings: new Map() };

export function historyKey(need: HistoryNeed): string {
  const feeds = [...need.feedKeys].sort().join(',');
  return need.kind === 'previous' ? `p|${feeds}|${need.onOrBefore}` : `s|${feeds}|${need.from}|${need.to}`;
}

/** `YYYY-MM-DD` shifted by whole days, in UTC so no time zone moves the date. */
export function shiftDate(date: string, days: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Several feeds read as one chart (thriller and mystery for one tab): best place first, each book once. */
export function mergeChart(rows: readonly { itemId: number; rank: number; feedKey: string }[]): number[] {
  const sorted = [...rows].sort((a, b) => a.rank - b.rank || a.feedKey.localeCompare(b.feedKey));
  return [...new Set(sorted.map((row) => row.itemId))];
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

/** A chart as it stands, with arrows against the kept night found for the earlier date, if any. */
export function chartRanking(currentIds: readonly number[], previous: NightOrder | undefined, basis: DiscoverBasis, limit: number): Ranking {
  const shown = currentIds.slice(0, limit);
  const night = previous?.night ?? null;
  const arrows = movements(shown, night ? previous!.ids : null);
  return { ids: shown.map((itemId, index) => ({ itemId, rank: index + 1, movement: arrows[index] })), basis, comparedWith: night };
}

/** The windows of a month or year standing ending today, and the same window one month earlier for the arrows. */
export function standingWindows(
  today: string,
  period: 'month' | 'year',
): { now: { from: string; to: string }; earlier: { from: string; to: string } } {
  const days = period === 'month' ? DISCOVER_HISTORY.monthDays : DISCOVER_HISTORY.yearDays;
  const earlierEnd = shiftDate(today, -DISCOVER_HISTORY.monthDays);
  return {
    now: { from: shiftDate(today, -(days - 1)), to: today },
    earlier: { from: shiftDate(earlierEnd, -(days - 1)), to: earlierEnd },
  };
}

/**
 * A genre's top books of the last 30 or 365 days from its kept weekly charts, once enough nights exist;
 * null before that, so the caller seeds the shelf instead. Arrows compare with the same standing one
 * month earlier, when that earlier window had enough nights too.
 */
/** The kept nights a month or year standing still needs, at least one. */
export function nightsLeft(now: Standing | undefined, period: 'month' | 'year'): number {
  const minNights = period === 'month' ? DISCOVER_HISTORY.monthMinNights : DISCOVER_HISTORY.yearMinNights;
  return Math.max(1, minNights - (now?.nights ?? 0));
}

export function historyStanding(
  now: Standing | undefined,
  earlier: Standing | undefined,
  today: string,
  period: 'month' | 'year',
  limit: number,
): Ranking | null {
  const minNights = period === 'month' ? DISCOVER_HISTORY.monthMinNights : DISCOVER_HISTORY.yearMinNights;
  if (!now || now.nights < minNights) return null;
  const compared = earlier && earlier.nights >= minNights ? earlier : null;
  const shown = now.ids.slice(0, limit);
  const arrows = movements(shown, compared ? compared.ids : null);
  return {
    ids: shown.map((itemId, index) => ({ itemId, rank: index + 1, movement: arrows[index] })),
    basis: { key: 'nightly', params: { nights: now.nights, since: now.firstNight ?? today } },
    comparedWith: compared ? standingWindows(today, period).earlier.to : null,
  };
}
