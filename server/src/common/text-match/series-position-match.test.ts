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
    expect(inferSeriesPositionFromTitle('The Empyrean 10,11,12', 'The Empyrean')).toBe(10);
    expect(inferSeriesPositionFromTitle('The Empyrean 1.12.3', 'The Empyrean')).toBe(1);
  });

  it('reads no position from numbers that are not one', () => {
    expect(inferSeriesPositionFromTitle('Frank Herbert - Dune 50th Anniversary Edition [EPUB]', 'Dune')).toBeNull();
    expect(inferSeriesPositionFromTitle('Dune 2nd Edition', 'Dune')).toBeNull();
    expect(inferSeriesPositionFromTitle('Dune 64kbps [M4B]', 'Dune')).toBeNull();
    expect(inferSeriesPositionFromTitle('Dune 1080p', 'Dune')).toBeNull();
    expect(inferSeriesPositionFromTitle('Dune v2.0 [M4B]', 'Dune')).toBeNull();
    expect(inferSeriesPositionFromTitle('The Empyrean 2024 Edition', 'The Empyrean')).toBeNull();
    expect(inferSeriesPositionFromTitle('The Empyrean 2024.05 [EPUB]', 'The Empyrean')).toBeNull();
  });

  it('matches a series name with a number in it word by word, as before', () => {
    expect(inferSeriesPositionFromTitle('Warhammer 40.000 - 3 - Horus Rising', 'Warhammer 40,000')).toBe(3);
    expect(inferSeriesPositionFromTitle('Warhammer 40 000 3 Horus', 'Warhammer 40,000')).toBe(3);
  });

  it('skips one volume word after the series name, as before', () => {
    expect(inferSeriesPositionFromTitle('Dune vol. 3', 'Dune')).toBe(3);
    expect(inferSeriesPositionFromTitle('Dune, Book 3.5', 'Dune')).toBe(3.5);
  });
});
