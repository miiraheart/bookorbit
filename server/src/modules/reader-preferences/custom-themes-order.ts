import { CUSTOM_THEMES_MAX, type CustomReaderTheme } from '@bookorbit/types';

/** What the reader sets on a custom page colour; the id is the key it is saved under. */
export type ThemeContent = Omit<CustomReaderTheme, 'id'>;

export interface StoredTheme extends ThemeContent {
  themeId: string;
  position: number;
  changedAt: number;
  deletedAt: number | null;
}

/** One save of the list, keyed by theme id, with change times on the server clock. */
export interface ThemeChange {
  set: Record<string, ThemeContent>;
  unset: string[];
  times: Record<string, number>;
  /** Added on a device: saved only when no theme, live or deleted, holds the id yet. */
  createOnly: string[];
}

export interface ThemeChangeResult {
  /** Every theme of the user after the change, deleted ones included. */
  writes: StoredTheme[];
  /** Ids whose row was added or changed. */
  changed: string[];
  /** Deleted themes past the ones kept, to remove for good. */
  purged: string[];
  /** Ids not saved because the user already has the most themes allowed. */
  refused: string[];
  nextPosition: number;
}

/** Deleted themes kept with their content, so an older client's list cannot bring them back. */
export const TOMBSTONES_KEPT = 100;

export function normalizedTheme(content: ThemeContent): ThemeContent {
  return {
    name: content.name.trim(),
    bg: content.bg.toLowerCase(),
    fg: content.fg.toLowerCase(),
    link: content.link.toLowerCase(),
    highlight: content.highlight.toLowerCase(),
  };
}

function sameContent(a: ThemeContent, b: ThemeContent): boolean {
  const x = normalizedTheme(a);
  const y = normalizedTheme(b);
  return x.name === y.name && x.bg === y.bg && x.fg === y.fg && x.link === y.link && x.highlight === y.highlight;
}

/**
 * Applies a save of the list theme by theme. The newest change of a theme wins as a whole (a tie goes
 * to the later arrival), a delete is kept as a tombstone, an edit newer than the delete brings the
 * theme back, and no change makes more than `CUSTOM_THEMES_MAX` themes live.
 */
export function applyThemeChange(stored: StoredTheme[], change: ThemeChange, { nextPosition }: { nextPosition: number }): ThemeChangeResult {
  const rows = new Map(stored.map((theme) => [theme.themeId, { ...theme }]));
  const changed = new Set<string>();
  const refused: string[] = [];
  let position = nextPosition;
  const live = () => [...rows.values()].filter((theme) => theme.deletedAt === null).length;

  for (const themeId of change.unset) {
    const at = change.times[themeId];
    const row = rows.get(themeId);
    if (at === undefined || !row || at < row.changedAt) continue;
    rows.set(themeId, { ...row, changedAt: at, deletedAt: at });
    changed.add(themeId);
  }

  const createOnly = new Set(change.createOnly);
  for (const [themeId, content] of Object.entries(change.set)) {
    const at = change.times[themeId];
    if (at === undefined) continue;
    const row = rows.get(themeId);
    if (row && (createOnly.has(themeId) || at < row.changedAt)) continue;
    const needsSlot = !row || row.deletedAt !== null;
    if (needsSlot && live() >= CUSTOM_THEMES_MAX) {
      refused.push(themeId);
      continue;
    }
    rows.set(themeId, {
      themeId,
      ...normalizedTheme(content),
      position: row ? row.position : position++,
      changedAt: at,
      deletedAt: null,
    });
    changed.add(themeId);
  }

  const tombstones = [...rows.values()].filter((theme) => theme.deletedAt !== null).sort((a, b) => b.deletedAt! - a.deletedAt!);
  const purged = tombstones
    .slice(TOMBSTONES_KEPT)
    .map((theme) => theme.themeId)
    .sort();
  for (const themeId of purged) rows.delete(themeId);

  return {
    writes: [...rows.values()].sort((a, b) => a.position - b.position),
    changed: [...changed].filter((themeId) => rows.has(themeId)),
    purged,
    refused,
    nextPosition: position,
  };
}

/**
 * The change an older client means when it saves its whole list at `at`: themes it has that the
 * server lacks are added, themes it has with other content are edits, themes it has unchanged are
 * left alone (so a theme deleted elsewhere stays deleted), and nothing is ever deleted, since such a
 * client cannot tell a removed theme from one it never saw.
 */
export function legacyThemeChange(stored: StoredTheme[], list: CustomReaderTheme[], at: number): ThemeChange {
  const rows = new Map(stored.map((theme) => [theme.themeId, theme]));
  const change: ThemeChange = { set: {}, unset: [], times: {}, createOnly: [] };
  for (const { id, ...content } of list) {
    const row = rows.get(id);
    if (row && sameContent(row, content)) continue;
    change.set[id] = content;
    change.times[id] = at;
    if (!row) change.createOnly.push(id);
  }
  return change;
}
