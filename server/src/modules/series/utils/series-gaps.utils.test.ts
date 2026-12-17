import { describe, expect, it } from 'vitest';

import { computeSeriesClassGaps, computeSeriesGaps, resolveLadderRange } from './series-gaps.utils';

describe('computeSeriesGaps', () => {
  it('still finds the missing volume when the series has a book 0 prequel', () => {
    expect(computeSeriesGaps(['0', '1', '2', '4'], 4, null)).toEqual([3]);
  });

  it('names nothing missing when only the prequel is owned', () => {
    expect(computeSeriesGaps(['0'], 1, null)).toEqual([]);
    expect(computeSeriesGaps(['0'], 1, 5)).toEqual([]);
  });

  it('treats a zero padded past the cast limit as a prequel', () => {
    expect(computeSeriesGaps(['0000000000', '1', '3'], 3, null)).toEqual([2]);
  });

  it('places novellas between volumes without hiding the gap around them', () => {
    expect(computeSeriesGaps(['1', '2', '2.5', '4'], 4, null)).toEqual([3]);
  });

  it('does not trust a provider total that may count the prequel', () => {
    expect(computeSeriesGaps(['0', '1', '2'], 3, 5)).toEqual([]);
    expect(computeSeriesGaps(['0', '1', '3'], 3, 5)).toEqual([2]);
    expect(computeSeriesGaps(['0', '1', '2', '4'], 4, 4)).toEqual([3]);
  });

  it('applies the same rule to each run of chapters', () => {
    const gaps = computeSeriesClassGaps(
      [
        { seriesIndex: '0', unit: 'chapter' },
        { seriesIndex: '1', unit: 'chapter' },
        { seriesIndex: '3', unit: 'chapter' },
      ],
      null,
    );

    expect(gaps.chapterGaps).toEqual([2]);
  });
});

describe('resolveLadderRange', () => {
  it('runs the ladder from the first main volume when a prequel is owned', () => {
    expect(resolveLadderRange(['0', '1', '2', '4'], 4, null)).toEqual({ from: 1, to: 4 });
  });

  it('draws no ladder when only the prequel is numbered', () => {
    expect(resolveLadderRange(['0'], 1, null)).toBeUndefined();
  });
});
