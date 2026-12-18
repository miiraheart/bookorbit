import { describe, expect, it } from 'vitest';

import { computeSeriesClassGaps, computeSeriesGaps, resolveLadderRange } from './series-gaps.utils';

describe('computeSeriesGaps', () => {
  it('still finds the missing volume when the series has a book 0 prequel', () => {
    expect(computeSeriesGaps(['0', '1', '2', '4'], 4, null, null)).toEqual([3]);
  });

  it('names nothing missing when only the prequel is owned', () => {
    expect(computeSeriesGaps(['0'], 1, null, null)).toEqual([]);
    expect(computeSeriesGaps(['0'], 1, 5, 'hardcover')).toEqual([]);
  });

  it('treats a zero padded past the cast limit as a prequel', () => {
    expect(computeSeriesGaps(['0000000000', '1', '3'], 3, null, null)).toEqual([2]);
  });

  it('reads a zero-padded number by its value and gives up on a number too large to place', () => {
    expect(computeSeriesGaps(['0', '1', '3', '0000000001'], 4, null, null)).toEqual([2]);
    expect(computeSeriesGaps(['1', '3', '12345678901'], 3, null, null)).toEqual([]);
    expect(computeSeriesGaps(['1', '3', '99999999999999999999'], 3, null, null)).toEqual([]);
    expect(resolveLadderRange(['1', '3', '99999999999999999999'], 3, null, null)).toBeUndefined();
  });

  it('places novellas between volumes without hiding the gap around them', () => {
    expect(computeSeriesGaps(['1', '2', '2.5', '4'], 4, null, null)).toEqual([3]);
  });

  it('trusts a total that names the last main number while a prequel or novella is owned', () => {
    expect(computeSeriesGaps(['0', '1', '2'], 3, 5, 'hardcover')).toEqual([3, 4, 5]);
    expect(computeSeriesGaps(['1', '2', '2.5'], 3, 4, 'hardcover')).toEqual([3, 4]);
    expect(computeSeriesGaps(['0', '1', '2', '4'], 4, 4, 'hardcover')).toEqual([3]);
  });

  it('does not trust a count that may include the prequel or novella', () => {
    expect(computeSeriesGaps(['0', '1', '2'], 3, 5, 'amazon')).toEqual([]);
    expect(computeSeriesGaps(['0', '1', '2'], 3, 3, 'manual')).toEqual([]);
    expect(computeSeriesGaps(['1', '2', '2.5'], 3, 3, 'manual')).toEqual([]);
    expect(computeSeriesGaps(['0', '1', '2'], 3, 5, null)).toEqual([]);
    expect(computeSeriesGaps(['1', '2', '2.5'], 3, 4, 'comicvine')).toEqual([]);
    expect(computeSeriesGaps(['0', '1', '3'], 3, 5, 'amazon')).toEqual([2]);
    expect(computeSeriesGaps(['0', '1', '2', '4'], 4, 4, 'amazon')).toEqual([3]);
  });

  it('keeps trusting any total when every owned book is in the main run', () => {
    expect(computeSeriesGaps(['1', '2'], 2, 4, 'amazon')).toEqual([3, 4]);
  });

  it('never trusts a total while a book has no usable number or runs past it', () => {
    expect(computeSeriesGaps(['1', '2'], 3, 5, 'hardcover')).toEqual([]);
    expect(computeSeriesGaps(['1', 'x'], 2, 5, 'hardcover')).toEqual([]);
    expect(computeSeriesGaps(['0', '1', '7'], 3, 5, 'hardcover')).toEqual([2, 3, 4, 5, 6]);
  });

  it('applies the same rule to each run of chapters', () => {
    const gaps = computeSeriesClassGaps(
      [
        { seriesIndex: '0', unit: 'chapter' },
        { seriesIndex: '1', unit: 'chapter' },
        { seriesIndex: '3', unit: 'chapter' },
      ],
      null,
      null,
    );

    expect(gaps.chapterGaps).toEqual([2]);
  });
});

describe('resolveLadderRange', () => {
  it('runs the ladder from the first main volume when a prequel is owned', () => {
    expect(resolveLadderRange(['0', '1', '2', '4'], 4, null, null)).toEqual({ from: 1, to: 4 });
  });

  it('runs the ladder to a trusted total while a prequel is owned', () => {
    expect(resolveLadderRange(['0', '1', '2'], 3, 5, 'hardcover')).toEqual({ from: 1, to: 5 });
    expect(resolveLadderRange(['0', '1', '2'], 3, 5, 'amazon')).toEqual({ from: 1, to: 2 });
  });

  it('draws no ladder when only the prequel is numbered', () => {
    expect(resolveLadderRange(['0'], 1, null, null)).toBeUndefined();
  });
});
