import { describe, expect, it } from 'vitest';

import { labelsChangingVisibility } from './label-visibility';

const rules = { includeTagIds: [], excludeTagIds: [], includeGenreIds: [], excludeGenreIds: [] };
const labels = {
  tags: [
    { bookId: 1, id: 5, name: 'Kept' },
    { bookId: 2, id: 5, name: 'Kept' },
    { bookId: 2, id: 6, name: 'Adult' },
    { bookId: 2, id: 7, name: 'Plain' },
  ],
  genres: [],
};

describe('labelsChangingVisibility', () => {
  it('names a label that would hide the kept book', () => {
    const readers = [{ userId: 3, rules: { ...rules, excludeTagIds: [6] } }];
    expect(labelsChangingVisibility('tag', 1, labels, readers)).toEqual([{ id: 6, name: 'Adult', widens: false }]);
  });

  it('names a label that would show the kept book', () => {
    const readers = [{ userId: 3, rules: { ...rules, includeTagIds: [7] } }];
    expect(labelsChangingVisibility('tag', 1, labels, readers)).toEqual([{ id: 7, name: 'Plain', widens: true }]);
  });

  it('names nothing when no reader is restricted', () => {
    expect(labelsChangingVisibility('tag', 1, labels, [])).toEqual([]);
  });
});
