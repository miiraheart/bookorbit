import { describe, expect, it } from 'vitest';

import { applyThemeChange, legacyThemeChange, type StoredTheme, type ThemeContent, TOMBSTONES_KEPT } from './custom-themes-order';

const calm: ThemeContent = { name: 'Calm', bg: '#f4efe4', fg: '#2b2620', link: '#1f5f8b', highlight: '#ffd54f' };
const night: ThemeContent = { name: 'Night', bg: '#101418', fg: '#e8e6e3', link: '#8ab4f8', highlight: '#5c6bc0' };

function stored(themeId: string, content: ThemeContent, changedAt: number, extra: Partial<StoredTheme> = {}): StoredTheme {
  return { themeId, ...content, position: 0, changedAt, deletedAt: null, ...extra };
}

const empty = { set: {}, unset: [], times: {}, createOnly: [] };

describe('custom theme changes', () => {
  it('keeps both themes when two devices add different ones', () => {
    const first = applyThemeChange([], { ...empty, set: { 'a-1': calm }, times: { 'a-1': 100 }, createOnly: ['a-1'] }, { nextPosition: 0 });
    const second = applyThemeChange(
      first.writes,
      { ...empty, set: { 'b-1': night }, times: { 'b-1': 90 }, createOnly: ['b-1'] },
      { nextPosition: first.nextPosition },
    );
    expect(second.writes.map((theme) => [theme.themeId, theme.position])).toEqual([
      ['a-1', 0],
      ['b-1', 1],
    ]);
  });

  it('keeps the newer edit when an older one arrives last, and lets a tie go to the later arrival', () => {
    const rows = [stored('a-1', calm, 200)];
    expect(
      applyThemeChange(rows, { ...empty, set: { 'a-1': { ...calm, name: 'Old' } }, times: { 'a-1': 150 } }, { nextPosition: 1 }).writes[0]!.name,
    ).toBe('Calm');
    expect(
      applyThemeChange(rows, { ...empty, set: { 'a-1': { ...calm, name: 'Tie' } }, times: { 'a-1': 200 } }, { nextPosition: 1 }).writes[0]!.name,
    ).toBe('Tie');
  });

  it('keeps a deleted theme deleted against an older edit, and brings it back for a newer one', () => {
    const deleted = applyThemeChange([stored('a-1', calm, 100)], { ...empty, unset: ['a-1'], times: { 'a-1': 200 } }, { nextPosition: 1 }).writes;
    expect(deleted[0]).toMatchObject({ deletedAt: 200, name: 'Calm' });
    expect(applyThemeChange(deleted, { ...empty, set: { 'a-1': night }, times: { 'a-1': 150 } }, { nextPosition: 1 }).writes[0]!.deletedAt).toBe(200);
    expect(applyThemeChange(deleted, { ...empty, set: { 'a-1': night }, times: { 'a-1': 250 } }, { nextPosition: 1 }).writes[0]).toMatchObject({
      deletedAt: null,
      name: 'Night',
    });
  });

  it('never lets a create-only add overwrite or bring back a theme with that id', () => {
    const deleted = [stored('a-1', calm, 100, { deletedAt: 120 })];
    const result = applyThemeChange(deleted, { ...empty, set: { 'a-1': night }, times: { 'a-1': 999 }, createOnly: ['a-1'] }, { nextPosition: 1 });
    expect(result.writes[0]).toMatchObject({ name: 'Calm', deletedAt: 120 });
    expect(result.refused).toEqual([]);
  });

  it('refuses a new theme past the limit, and a theme brought back past it, and keeps the rest of the change', () => {
    const twelve = Array.from({ length: 12 }, (_, i) => stored(`t-${i}`, calm, 10, { position: i }));
    const withTombstone = [...twelve, stored('gone', night, 10, { deletedAt: 20, position: 12 })];
    const result = applyThemeChange(
      withTombstone,
      {
        ...empty,
        set: { new: night, gone: night, 't-0': { ...calm, name: 'Edited' } },
        times: { new: 50, gone: 50, 't-0': 50 },
        createOnly: ['new'],
      },
      { nextPosition: 13 },
    );
    expect(result.refused.sort()).toEqual(['gone', 'new']);
    expect(result.writes.find((theme) => theme.themeId === 't-0')!.name).toBe('Edited');
    expect(result.writes.filter((theme) => theme.deletedAt === null)).toHaveLength(12);
  });

  it('stores colours in lower case', () => {
    const result = applyThemeChange([], { ...empty, set: { 'a-1': { ...calm, bg: '#F4EFE4' } }, times: { 'a-1': 1 } }, { nextPosition: 0 });
    expect(result.writes[0]!.bg).toBe('#f4efe4');
  });

  it(`keeps the newest ${TOMBSTONES_KEPT} deleted themes and lets older ones go`, () => {
    const tombstones = Array.from({ length: TOMBSTONES_KEPT + 3 }, (_, i) => stored(`d-${i}`, calm, i, { deletedAt: i }));
    const result = applyThemeChange(tombstones, empty, { nextPosition: 0 });
    expect(result.purged).toEqual(['d-0', 'd-1', 'd-2']);
  });
});

describe('a list sent whole by an older client', () => {
  const rows = [stored('a-1', calm, 100), stored('gone', night, 100, { deletedAt: 300 })];

  it('adds what is new, changes what differs, and deletes nothing', () => {
    const change = legacyThemeChange(
      rows,
      [
        { id: 'a-1', ...calm, name: 'Renamed' },
        { id: 'b-1', ...night },
      ],
      500,
    );
    expect(change).toEqual({
      set: { 'a-1': { ...calm, name: 'Renamed' }, 'b-1': night },
      unset: [],
      times: { 'a-1': 500, 'b-1': 500 },
      createOnly: ['b-1'],
    });
  });

  it('leaves alone a theme it still holds unchanged, so a theme deleted elsewhere stays deleted', () => {
    const change = legacyThemeChange(
      rows,
      [
        { id: 'a-1', ...calm, bg: calm.bg.toUpperCase() },
        { id: 'gone', ...night },
      ],
      500,
    );
    expect(change.set).toEqual({});
  });
});
