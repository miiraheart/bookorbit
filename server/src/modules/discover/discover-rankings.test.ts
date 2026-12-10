import { describe, expect, it } from 'vitest';

import type { ChartSnapshotRow } from './discover-history.repository';
import { localDate } from './discover-night-plan';
import { chartRanking, historyStanding, movements, shiftDate } from './discover-rankings';

const FEED = 'gr:most_read:fantasy';
const TODAY = '2026-12-10';

/** One night of a chart: the item ids in order. */
function night(date: string, ids: number[]): ChartSnapshotRow[] {
  return ids.map((itemId, index) => ({ feedKey: FEED, chartDate: date, itemId, rank: index + 1 }));
}

/** `count` nights ending `endOffset` days before today, each with the same order. */
function nights(count: number, ids: number[], endOffset = 0): ChartSnapshotRow[] {
  return Array.from({ length: count }, (_, index) => night(shiftDate(TODAY, -(endOffset + index)), ids)).flat();
}

const ratings =
  (counts: Record<number, number> = {}) =>
  (itemId: number) =>
    counts[itemId] ?? 0;

describe('Discover rankings', () => {
  it('counts dates in whole days and reads the server date', () => {
    expect(shiftDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(localDate(new Date(2026, 11, 10, 3, 30).getTime())).toBe('2026-12-10');
  });

  it('marks each book up, down, same or new against an earlier order, and draws no arrows without one', () => {
    expect(movements([1, 2, 3, 4], [2, 1, 3])).toEqual(['up', 'down', 'same', 'new']);
    expect(movements([1, 2], null)).toEqual([null, null]);
  });

  it('compares a chart with the kept night one week earlier, or the closest before it', () => {
    const history = [...night('2026-12-02', [2, 1, 5]), ...night('2026-12-04', [1, 2, 5])];
    const ranking = chartRanking([1, 2, 3, 5], history, TODAY, 7, { key: 'goodreadsGenreWeek', params: {} }, 3);
    expect(ranking.comparedWith).toBe('2026-12-02');
    expect(ranking.ids).toEqual([
      { itemId: 1, rank: 1, movement: 'up' },
      { itemId: 2, rank: 2, movement: 'down' },
      { itemId: 3, rank: 3, movement: 'new' },
    ]);
  });

  it('has no arrows on the first nights, before any earlier chart was kept', () => {
    const ranking = chartRanking([1, 2], night(TODAY, [1, 2]), TODAY, 7, { key: 'x', params: {} }, 10);
    expect(ranking.comparedWith).toBeNull();
    expect(ranking.ids.map((id) => id.movement)).toEqual([null, null]);
  });

  it('waits for seven nights before a month standing replaces the seed', () => {
    expect(historyStanding(nights(6, [1, 2, 3]), TODAY, 'month', ratings(), 10)).toBeNull();
    expect(historyStanding(nights(7, [1, 2, 3]), TODAY, 'month', ratings(), 10)).not.toBeNull();
  });

  it('ranks the month by points over its nights, a tie going to the more rated book, and says how it was computed', () => {
    const history = [...nights(5, [1, 2, 3]), ...nights(5, [3, 2, 1], 5)];
    const standing = historyStanding(history, TODAY, 'month', ratings({ 1: 10, 3: 500 }), 10)!;
    expect(standing.ids.map((id) => id.itemId)).toEqual([3, 1, 2]);
    expect(standing.basis).toEqual({ key: 'nightly', params: { nights: 10, since: shiftDate(TODAY, -9) } });
    expect(standing.comparedWith).toBeNull();
  });

  it('leaves out nights older than the window', () => {
    const history = [...nights(8, [1, 2]), ...night(shiftDate(TODAY, -40), [9])];
    expect(historyStanding(history, TODAY, 'month', ratings(), 10)!.ids.map((id) => id.itemId)).toEqual([1, 2]);
  });

  it('draws month arrows against the month before once that month had enough nights too', () => {
    const history = [...nights(8, [2, 1]), ...nights(8, [1, 2], 30)];
    const standing = historyStanding(history, TODAY, 'month', ratings(), 10)!;
    expect(standing.comparedWith).toBe(shiftDate(TODAY, -30));
    expect(standing.ids).toEqual([
      { itemId: 2, rank: 1, movement: 'up' },
      { itemId: 1, rank: 2, movement: 'down' },
    ]);
  });

  it('needs thirty nights for a year standing', () => {
    expect(historyStanding(nights(29, [1]), TODAY, 'year', ratings(), 10)).toBeNull();
    expect(historyStanding(nights(30, [1]), TODAY, 'year', ratings(), 10)!.basis.params.nights).toBe(30);
  });
});
