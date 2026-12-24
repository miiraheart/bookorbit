import { inferSeriesPositionFromTitle, sameSeriesPosition } from './series-position-match';

describe('inferSeriesPositionFromTitle', () => {
  it('reads a half number right after the series name', () => {
    expect(inferSeriesPositionFromTitle('The Empyrean 3.5 - Threshing Day', 'The Empyrean')).toBe('3.5');
    expect(inferSeriesPositionFromTitle('The Empyrean Book 3.5 [EPUB]', 'The Empyrean')).toBe('3.5');
  });

  it('still reads a whole number after the series name', () => {
    expect(inferSeriesPositionFromTitle('The Empyrean 3 - Onyx Storm', 'The Empyrean')).toBe('3');
    expect(inferSeriesPositionFromTitle('The Empyrean 3.epub', 'The Empyrean')).toBe('3');
  });

  it('keeps the position as written, so 3.10 stays 3.10', () => {
    expect(inferSeriesPositionFromTitle('The Empyrean 3.10 - A Novella', 'The Empyrean')).toBe('3.10');
    expect(inferSeriesPositionFromTitle('A Novella (Book 3.10)', null)).toBe('3.10');
  });

  it('reads a half number after an explicit marker', () => {
    expect(inferSeriesPositionFromTitle('Threshing Day (Book 3.5)', null)).toBe('3.5');
    expect(inferSeriesPositionFromTitle('Threshing Day #3.5', null)).toBe('3.5');
  });

  it('reads a list of volumes as its first volume, never as a fraction', () => {
    expect(inferSeriesPositionFromTitle('The Empyrean 1,2,3', 'The Empyrean')).toBe('1');
    expect(inferSeriesPositionFromTitle('Book 1,2,3 - The Empyrean', null)).toBe('1');
    expect(inferSeriesPositionFromTitle('The Empyrean 1.2.3', 'The Empyrean')).toBe('1');
    expect(inferSeriesPositionFromTitle('The Empyrean 10,11,12', 'The Empyrean')).toBe('10');
    expect(inferSeriesPositionFromTitle('The Empyrean 1.12.3', 'The Empyrean')).toBe('1');
    expect(inferSeriesPositionFromTitle('The Empyrean 1,2 [EPUB]', 'The Empyrean')).toBe('1');
    expect(inferSeriesPositionFromTitle('The Empyrean 3,5 - Threshing Day', 'The Empyrean')).toBe('3');
    expect(inferSeriesPositionFromTitle('The Empyrean 3.5,4 [EPUB]', 'The Empyrean')).toBe('3.5');
  });

  it('reads a list that holds a half number after a marker as its first volume, in either order', () => {
    expect(inferSeriesPositionFromTitle('Book 3.5,4 [EPUB]', null)).toBe('3.5');
    expect(inferSeriesPositionFromTitle('Empyrean #3.5,4', null)).toBe('3.5');
    expect(inferSeriesPositionFromTitle('Book 4,3.5 [EPUB]', null)).toBe('4');
    expect(inferSeriesPositionFromTitle('Empyrean #4,3.5', null)).toBe('4');
    expect(inferSeriesPositionFromTitle('Book 3.5, 4', null)).toBe('3.5');
  });

  it('keeps a comma fraction that a year follows after a marker', () => {
    expect(inferSeriesPositionFromTitle('Saga.Book.2,5.2019.RETAIL', null)).toBe('2.5');
    expect(inferSeriesPositionFromTitle('Saga #2,5.2019', null)).toBe('2.5');
  });

  it('reads no position from numbers that are not one', () => {
    expect(inferSeriesPositionFromTitle('Frank Herbert - Dune 50th Anniversary Edition [EPUB]', 'Dune')).toBeNull();
    expect(inferSeriesPositionFromTitle('Dune 2nd Edition', 'Dune')).toBeNull();
    expect(inferSeriesPositionFromTitle('Dune 64kbps [M4B]', 'Dune')).toBeNull();
    expect(inferSeriesPositionFromTitle('Dune 1080p', 'Dune')).toBeNull();
    expect(inferSeriesPositionFromTitle('Dune v2.0 [M4B]', 'Dune')).toBeNull();
    expect(inferSeriesPositionFromTitle('Dune 2 1.5GB', 'Dune')).toBe('2');
    expect(inferSeriesPositionFromTitle('The Empyrean 2024 Edition', 'The Empyrean')).toBeNull();
    expect(inferSeriesPositionFromTitle('The Empyrean 2024.05 [EPUB]', 'The Empyrean')).toBeNull();
  });

  it('keeps the whole number live read before a size, and reads a decimal that is no size', () => {
    expect(inferSeriesPositionFromTitle('Dune 1.5 GB [M4B]', 'Dune')).toBe('1');
    expect(inferSeriesPositionFromTitle('Dune 1.5GB', 'Dune')).toBe('1');
    expect(inferSeriesPositionFromTitle('Dune 1.5 audiobook', 'Dune')).toBe('1.5');
  });

  it('never reads a year after the volume as its fraction', () => {
    const wheel = 'Robert.Jordan.-.The.Eye.Of.The.World.The.Wheel.Of.Time.1.2000.RETAIL.EPUB.eBook-CTO';
    expect(inferSeriesPositionFromTitle(wheel, 'The Wheel of Time')).toBe('1');
    expect(inferSeriesPositionFromTitle('The.Empyrean.03.1999.EPUB', 'The Empyrean')).toBe('03');
    expect(inferSeriesPositionFromTitle('The.Empyrean.Book.1.2000.EPUB', 'The Empyrean')).toBe('1');
    expect(inferSeriesPositionFromTitle('Onyx.Storm.Book.1.2000.EPUB', null)).toBe('1');
  });

  it('keeps a real fraction that a year follows', () => {
    expect(inferSeriesPositionFromTitle('The.Empyrean.1.5.2003.EPUB', 'The Empyrean')).toBe('1.5');
    expect(inferSeriesPositionFromTitle('The.Empyrean.3.10.2003.EPUB', 'The Empyrean')).toBe('3.10');
    expect(inferSeriesPositionFromTitle('Threshing.Day.Book.1.5.2003.EPUB', null)).toBe('1.5');
  });

  it('reads no position from a year alone, and the first volume of a range', () => {
    expect(inferSeriesPositionFromTitle('The.Empyrean.2003.EPUB', 'The Empyrean')).toBeNull();
    expect(inferSeriesPositionFromTitle('The.Empyrean.1-3.2003.EPUB', 'The Empyrean')).toBe('1');
  });

  it('matches a series name with a number in it word by word, as before', () => {
    expect(inferSeriesPositionFromTitle('Warhammer 40.000 - 3 - Horus Rising', 'Warhammer 40,000')).toBe('3');
    expect(inferSeriesPositionFromTitle('Warhammer 40 000 3 Horus', 'Warhammer 40,000')).toBe('3');
  });

  it('skips one volume word after the series name, as before', () => {
    expect(inferSeriesPositionFromTitle('Dune vol. 3', 'Dune')).toBe('3');
    expect(inferSeriesPositionFromTitle('Dune, Book 3.5', 'Dune')).toBe('3.5');
  });
});

describe('sameSeriesPosition', () => {
  it('holds a whole number equal to itself however it is padded', () => {
    expect(sameSeriesPosition('3', '03')).toBe(true);
    expect(sameSeriesPosition('3', '3.0')).toBe(true);
    expect(sameSeriesPosition(3, '3')).toBe(true);
  });

  it('keeps 3.1 and 3.10 apart, as the series page does', () => {
    expect(sameSeriesPosition('3.1', '3.10')).toBe(false);
    expect(sameSeriesPosition('3.10', '3.10')).toBe(true);
    expect(sameSeriesPosition('3.5', '3,5')).toBe(true);
  });

  it('never matches 3 with 3.5', () => {
    expect(sameSeriesPosition('3', '3.5')).toBe(false);
    expect(sameSeriesPosition('3.5', '3')).toBe(false);
  });
});
