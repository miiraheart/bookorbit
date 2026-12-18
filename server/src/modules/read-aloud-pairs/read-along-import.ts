import type { ReadAlongPairSource } from '@bookorbit/types';

import { parseReadAlongPairsStore, unreadableKeys } from './read-aloud-pairs-store';

/** The users that exist now: `paired_by` is the one link of a pair that is a foreign key. */
export interface ReadAlongImportExisting {
  users: ReadonlySet<number>;
}

export interface ReadAlongImportPair {
  audiobookBookId: number;
  ebookBookId: number;
  ebookFileId: number;
  ebookFileHash: string | null;
  language: string | null;
  source: ReadAlongPairSource;
  pairedBy: number | null;
  pairedAt: Date;
}

export interface ReadAlongImportLink {
  audiobookBookId: number;
  ebookBookId: number;
}

export interface ReadAlongImportCount {
  stored: number;
  imported: number;
  unreadable: number;
}

export interface ReadAlongImportPlan {
  pairs: ReadAlongImportPair[];
  dismissals: ReadAlongImportLink[];
  suggestions: ReadAlongImportLink[];
  /** Keys of the stored row this version cannot read; they stay in the old row. */
  unreadable: string[];
  counts: { pairs: ReadAlongImportCount; dismissals: ReadAlongImportCount; suggestions: ReadAlongImportCount };
  /** Every stored entry is imported or left unread, counted against the raw row. */
  balanced: boolean;
}

/**
 * What moving the `read_aloud_pairs_v1` row into tables would write. Pure, so the counts can be
 * checked before anything is written; the row itself is never changed. Every entry it can read is
 * imported as it is, a deleted or merged book's included: the pair prune moves or removes those
 * afterwards, as it does today. A user who is gone becomes no user.
 */
export function planReadAlongImport(raw: string | null | undefined, existing: ReadAlongImportExisting): ReadAlongImportPlan {
  const store = parseReadAlongPairsStore(raw);
  const unreadable = unreadableKeys(store);
  const pairs: ReadAlongImportPair[] = [];
  for (const [key, entry] of Object.entries(store.pairs)) {
    const pairedAt = new Date(entry.pairedAt);
    if (Number.isNaN(pairedAt.getTime())) {
      unreadable.push(key);
      continue;
    }
    pairs.push({
      audiobookBookId: Number(key),
      ebookBookId: entry.ebookBookId,
      ebookFileId: entry.ebookFileId,
      ebookFileHash: entry.fileHash,
      language: entry.language ?? null,
      source: entry.source ?? 'manual',
      pairedBy: entry.pairedBy !== null && existing.users.has(entry.pairedBy) ? entry.pairedBy : null,
      pairedAt,
    });
  }
  const links = (lists: Record<string, number[]>): ReadAlongImportLink[] =>
    Object.entries(lists).flatMap(([key, ebookIds]) => ebookIds.map((ebookBookId) => ({ audiobookBookId: Number(key), ebookBookId })));
  const dismissals = links(store.dismissed);
  const suggestions = links(store.suggested);

  const unread = store.unreadable ?? { pairs: {}, dismissed: {}, suggested: {} };
  const counts = {
    pairs: countOf(pairs.length, unreadable.length - Object.keys(unread.dismissed).length - Object.keys(unread.suggested ?? {}).length),
    dismissals: countOf(dismissals.length, Object.keys(unread.dismissed).length),
    suggestions: countOf(suggestions.length, Object.keys(unread.suggested ?? {}).length),
  };
  const stored = rawCounts(raw);
  return {
    pairs,
    dismissals,
    suggestions,
    unreadable,
    counts,
    balanced: counts.pairs.stored === stored.pairs && counts.dismissals.stored === stored.dismissed && counts.suggestions.stored === stored.suggested,
  };
}

function countOf(imported: number, unreadable: number): ReadAlongImportCount {
  return { stored: imported + unreadable, imported, unreadable };
}

/**
 * Entries in the raw row, counted without the parser: a pair per key, a dismissal or suggestion per
 * distinct ebook id in a list (the store has always dropped repeats and ids that are not ids), and a
 * value that is not a list as one entry, which stays unread.
 */
function rawCounts(raw: string | null | undefined): { pairs: number; dismissed: number; suggested: number } {
  // The store parser has already refused a row that is not a JSON object of a known version.
  const value: Record<string, unknown> = raw && raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {};
  const ids = (list: unknown[]) => new Set(list.filter((id) => typeof id === 'number' && Number.isInteger(id) && id > 0)).size;
  const lists = (field: unknown) =>
    Object.values(isObject(field) ? field : {}).reduce<number>((total, entry) => total + (Array.isArray(entry) ? ids(entry) : 1), 0);
  return {
    pairs: Object.keys(isObject(value.pairs) ? value.pairs : {}).length,
    dismissed: lists(value.dismissed),
    suggested: lists(value.suggested),
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
