import { inferSeriesPositionFromTitle } from './series-position-match';

describe('inferSeriesPositionFromTitle', () => {
  it('reads a half number right after the series name', () => {
    expect(inferSeriesPositionFromTitle('The Empyrean 3.5 - Threshing Day', 'The Empyrean')).toBe(3.5);
    expect(inferSeriesPositionFromTitle('The Empyrean 3,5 - Threshing Day', 'The Empyrean')).toBe(3.5);
    expect(inferSeriesPositionFromTitle('The Empyrean Book 3.5 [EPUB]', 'The Empyrean')).toBe(3.5);
  });

  it('still reads a whole number after the series name', () => {
    expect(inferSeriesPositionFromTitle('The Empyrean 3 - Onyx Storm', 'The Empyrean')).toBe(3);
    expect(inferSeriesPositionFromTitle('The Empyrean 3.epub', 'The Empyrean')).toBe(3);
  });

  it('reads a half number after an explicit marker', () => {
    expect(inferSeriesPositionFromTitle('Threshing Day (Book 3.5)', null)).toBe(3.5);
    expect(inferSeriesPositionFromTitle('Threshing Day #3.5', null)).toBe(3.5);
  });

  it('reads a list of volumes as its first volume, never as a fraction', () => {
    expect(inferSeriesPositionFromTitle('The Empyrean 1,2,3', 'The Empyrean')).toBe(1);
    expect(inferSeriesPositionFromTitle('Book 1,2,3 - The Empyrean', null)).toBe(1);
    expect(inferSeriesPositionFromTitle('The Empyrean 1.2.3', 'The Empyrean')).toBe(1);
  });

  it('reads no position from numbers that are not one', () => {
    expect(inferSeriesPositionFromTitle('Dune 2 (5.1 Surround) [M4B]', 'Dune')).toBe(2);
    expect(inferSeriesPositionFromTitle('Dune v2.0 [M4B]', 'Dune')).toBeNull();
    expect(inferSeriesPositionFromTitle('The Empyrean 2024 Edition', 'The Empyrean')).toBeNull();
  });
});
