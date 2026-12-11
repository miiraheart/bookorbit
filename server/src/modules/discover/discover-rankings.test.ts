import { describe, expect, it } from 'vitest';

import { historyNeeds } from './discover-chart-shelves';
import { localDate } from './discover-night-plan';
import { chartRanking, historyKey, historyStanding, movements, shiftDate, standingWindows } from './discover-rankings';

const TODAY = '2026-12-10';
const basis = { key: 'goodreadsGenreWeek', params: {} };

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

  it('compares a chart with the kept night found for the earlier date', () => {
    const ranking = chartRanking([1, 2, 3, 5], { night: '2026-12-02', ids: [2, 1, 5] }, basis, 3);
    expect(ranking.comparedWith).toBe('2026-12-02');
    expect(ranking.ids).toEqual([
      { itemId: 1, rank: 1, movement: 'up' },
      { itemId: 2, rank: 2, movement: 'down' },
      { itemId: 3, rank: 3, movement: 'new' },
    ]);
  });

  it('has no arrows on the first nights, before any earlier chart was kept', () => {
    for (const previous of [undefined, { night: null, ids: [] }]) {
      const ranking = chartRanking([1, 2], previous, basis, 10);
      expect(ranking.comparedWith).toBeNull();
      expect(ranking.ids.map((id) => id.movement)).toEqual([null, null]);
    }
  });

  it('reads a month as the last 30 days and compares it with the 30 days before', () => {
    expect(standingWindows(TODAY, 'month')).toEqual({ now: { from: '2026-11-11', to: TODAY }, earlier: { from: '2026-10-12', to: '2026-11-10' } });
    expect(standingWindows(TODAY, 'year').now).toEqual({ from: '2025-12-11', to: TODAY });
  });

  it('waits for seven nights before a month standing replaces the seed, and thirty for a year', () => {
    expect(historyStanding({ ids: [1], nights: 6, firstNight: '2026-12-05' }, undefined, TODAY, 'month', 10)).toBeNull();
    expect(historyStanding({ ids: [1], nights: 7, firstNight: '2026-12-04' }, undefined, TODAY, 'month', 10)).not.toBeNull();
    expect(historyStanding({ ids: [1], nights: 29, firstNight: '2026-11-12' }, undefined, TODAY, 'year', 10)).toBeNull();
    expect(historyStanding(undefined, undefined, TODAY, 'year', 10)).toBeNull();
  });

  it('says how a standing was computed, and draws arrows only when the earlier window had enough nights', () => {
    const now = { ids: [2, 1, 3], nights: 10, firstNight: '2026-12-01' };
    const lone = historyStanding(now, { ids: [1, 2], nights: 3, firstNight: '2026-11-08' }, TODAY, 'month', 2)!;
    expect(lone).toEqual({
      ids: [
        { itemId: 2, rank: 1, movement: null },
        { itemId: 1, rank: 2, movement: null },
      ],
      basis: { key: 'nightly', params: { nights: 10, since: '2026-12-01' } },
      comparedWith: null,
    });
    const compared = historyStanding(now, { ids: [1, 2], nights: 8, firstNight: '2026-11-01' }, TODAY, 'month', 3)!;
    expect(compared.comparedWith).toBe('2026-11-10');
    expect(compared.ids.map((id) => id.movement)).toEqual(['up', 'down', 'new']);
  });

  it('asks the history for a bounded number of small answers per tab, never the nights themselves', () => {
    expect(historyNeeds('all', TODAY)).toHaveLength(11);
    const fantasy = historyNeeds('fantasy', TODAY);
    expect(fantasy).toHaveLength(16);
    expect(fantasy.filter((need) => need.kind === 'standing')).toHaveLength(8);
    expect(new Set(fantasy.map(historyKey)).size).toBe(16);
    expect(fantasy.filter((need) => need.feedKeys.includes('ap:chart:fr:fantasy'))).toHaveLength(5);
    expect(historyNeeds('mystery-thriller', TODAY).find((need) => need.kind === 'standing' && !need.feedKeys[0].startsWith('ap:'))?.feedKeys).toEqual(
      ['gr:most_read:thriller', 'gr:most_read:mystery'],
    );
  });
});
