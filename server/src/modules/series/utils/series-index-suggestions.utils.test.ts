import { describe, expect, it } from 'vitest';

import { suggestSeriesIndexes } from './series-index-suggestions.utils';

type Row = { title: string; folder: string; series: string; values: string[]; singleVolumeName?: boolean };

// Real unnumbered series members from a live library, plus the traps a careless parser falls into.
const ROWS: Row[] = [
  { title: 'The Wheel of Time Book 7 - A Crown of Swords', folder: '07 A Crown of Swords', series: 'The Wheel of Time', values: ['7'] },
  { title: 'The Wheel of Time Book 10 - Crossroads of Twilight', folder: '10 Crossroads of Twilight', series: 'The Wheel of Time', values: ['10'] },
  { title: 'The Wheel of Time Book 14 - A Memory of Light', folder: '14 A Memory of Light', series: 'The Wheel of Time', values: ['14'] },
  { title: 'The Wheel of Time - A Fire Within the Ways', folder: '14b A Fire Within the Ways', series: 'The Wheel of Time', values: [] },
  { title: 'Blood and Ash Book 1 - From Blood and Ash', folder: '01 From Blood and Ash', series: 'Blood and Ash Universe', values: ['1'] },
  {
    title: 'Blood and Ash Book 2 - A Kingdom of Flesh and Fire',
    folder: '02 A Kingdom of Flesh and Fire',
    series: 'Blood and Ash Universe',
    values: ['2'],
  },
  {
    title: 'The Crown of Gilded Bones (1 of 2) [Dramatized Adaptation]',
    folder: 'Blood and Ash [03] The Crown of Gilded Bones (1 of 2)',
    series: 'Blood and Ash 3',
    values: [],
    singleVolumeName: true,
  },
  { title: 'Hierarchy Book 1 - The Will of the Many', folder: '01 The Will of the Many', series: 'Hierarchy', values: ['1'] },
  { title: 'Mistborn: The Final Empire', folder: '01 The Final Empire', series: 'Mistborn', values: ['1'] },
  { title: 'The Bloodsworn Saga Book 2 - The Hunger of the Gods', folder: '02 The Hunger of the Gods', series: 'The Bloodsworn Saga', values: ['2'] },
  {
    title: 'The War of Lost Hearts Book 1 - Daughter of No Worlds',
    folder: '01 Daughter of No Worlds',
    series: 'The War of Lost Hearts',
    values: ['1'],
  },
  { title: 'The Stormlight Archive Book 2.5 - Edgedancer', folder: '02.5 Edgedancer', series: 'The Stormlight Archive', values: ['2.5'] },
  {
    title: 'Dawnshard [Dramatized Adaptation]: The Stormlight Archive',
    folder: 'Stormlight Archive [03.5] Dawnshard (updated)',
    series: 'Stormlight Archive',
    values: ['3.5'],
  },
  { title: 'The Wild Robot - Part 1', folder: '[1] The Wild Robot', series: 'The Wild Robot', values: ['1'] },
  {
    title: 'Dark Age (1 of 3) [Dramatized Adaptation]',
    folder: 'Red Rising Saga [05] Dark Age (1 of 3)',
    series: 'Red Rising 5',
    values: [],
    singleVolumeName: true,
  },
  {
    title: "The Brain's Way of Healing",
    folder: 'Jordan B. Peterson - 12 Rules for Life An Antidote to Chaos (Unabridged)',
    series: '12 Rules for Life',
    values: [],
  },
  {
    title: 'Isaac Asimov-(f05) The Second Foundation-cd8 Of 801',
    folder: 'CD 01',
    series: 'Asimov - Foundation - Book 03 - Second Foundation (new version - Scott Brick)',
    values: [],
    singleVolumeName: true,
  },
  {
    title: 'The Foundation Trilogy (Dramatized)',
    folder: 'Isaac Asimov - Foundation 01 - Foundation (new version - Scott Brick)',
    series: 'Isaac Asimov - Foundation 01 - Foundation (new version - Scott Brick)',
    values: [],
    singleVolumeName: true,
  },
  {
    title: 'The Empress of Salt and Fortune: Singing Hills Cycle, Book 1',
    folder: 'The Empress of Salt and Fortune - Nghi Vo',
    series: 'The Mistborn Saga',
    values: [],
  },
  { title: 'A Day of Fallen Night', folder: 'A Day of Fallen Night', series: 'Roots of Chaos', values: [] },
  { title: 'The Count of Monte Cristo', folder: 'The Count of Monte Cristo (2013)', series: 'The Count of Monte Cristo', values: [] },
  { title: 'Immanuel’s Veins', folder: "Immanuel's Veins (2011)", series: 'Books of History Chronicles', values: [] },
  { title: 'Katabasis: A Novel', folder: 'R.F. Kuang - Katabasis', series: 'Adult', values: [] },
  // Traps
  { title: 'Discworld Books 1-3', folder: 'Discworld Books 1-3', series: 'Discworld', values: [] },
  { title: 'Discworld Book 1-3', folder: 'Discworld Omnibus', series: 'Discworld', values: [] },
  { title: 'Discworld Book 1\u20133', folder: 'Discworld Omnibus', series: 'Discworld', values: [] },
  { title: 'The Expanse Book 3 of 9 - Abaddon’s Gate', folder: 'Abaddon’s Gate', series: 'The Expanse', values: ['3'] },
  { title: 'The Expanse Book 1999', folder: 'Leviathan Wakes (1999)', series: 'The Expanse', values: [] },
  { title: 'Stormlight Book 14b', folder: 'Stormlight #3a', series: 'Stormlight', values: [] },
  { title: '11.22.63', folder: '11 22 63', series: 'Stephen King Standalones', values: [] },
  { title: '1984', folder: '1984', series: 'Penguin Modern Classics', values: [] },
  { title: 'Leviathan Wakes', folder: '064k Leviathan Wakes', series: 'The Expanse', values: [] },
  { title: 'Dune', folder: 'Disc 2', series: 'Dune Chronicles', values: [] },
  // Review findings: a space after "Vol.", a bracketed number in a title that names another series,
  // and two numbers in one source.
  { title: 'Dune Vol. 2', folder: '', series: 'Dune', values: ['2'] },
  { title: 'Other Saga [03]', folder: '', series: 'Mistborn', values: [] },
  { title: 'Mistborn [03]', folder: '', series: 'Mistborn', values: ['3'] },
  { title: 'Dune Book 1 & Book 2', folder: 'Dune Book 1 & Book 2', series: 'Dune', values: [] },
  { title: 'Dune #1 and #2', folder: '', series: 'Dune', values: [] },
  // A longer series name that starts with this one, and a folder word found only inside another word.
  { title: 'Shadows of Self (Mistborn Era 2, Book 2)', folder: 'Book 2 - Shadows of Self', series: 'Mistborn', values: ['2'] },
  { title: 'The Heart of the Matter', folder: '12 Art', series: 'Greene', values: [] },
  { title: 'The Expanse Book 1 - Leviathan Wakes', folder: '02 Leviathan Wakes', series: 'The Expanse', values: ['1', '2'] },
];

describe('suggestSeriesIndexes', () => {
  it.each(ROWS)('$series / $title', (row) => {
    const result = suggestSeriesIndexes({ title: row.title, folderName: row.folder, seriesName: row.series });

    expect(result.suggestions.map((suggestion) => suggestion.value)).toEqual(row.values);
    expect(result.singleVolumeName).toBe(row.singleVolumeName ?? false);
  });

  it('does not let a title that names a longer series vouch for the folder number', () => {
    const { suggestions } = suggestSeriesIndexes({
      title: 'Shadows of Self (Mistborn Era 2, Book 2)',
      folderName: 'Book 2 - Shadows of Self',
      seriesName: 'Mistborn',
    });
    expect(suggestions).toEqual([{ value: '2', sources: ['folder'], evidence: 'Book 2' }]);
  });

  it('names every source that agrees on a number and quotes what it read', () => {
    const result = suggestSeriesIndexes({
      title: 'The Wheel of Time Book 7 - A Crown of Swords',
      folderName: '07 A Crown of Swords',
      seriesName: 'The Wheel of Time',
    });

    expect(result.suggestions).toEqual([{ value: '7', sources: ['title', 'folder'], evidence: 'Book 7' }]);
  });

  it('reads a book with no folder or no title without failing', () => {
    expect(suggestSeriesIndexes({ title: null, folderName: null, seriesName: 'The Wheel of Time' }).suggestions).toEqual([]);
    expect(suggestSeriesIndexes({ title: 'Book 3', folderName: null, seriesName: '' }).suggestions).toEqual([]);
  });
});
