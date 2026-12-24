import type { ReadAlongPairSource } from '@bookorbit/types';

import { parseReadAlongPairsStore, unreadableKeys } from './read-aloud-pairs-store';

/** The width of `read_along_pairs.language`. */
export const READ_ALONG_LANGUAGE_MAX = 16;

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

export interface ReadAlongImportPlan {
  pairs: ReadAlongImportPair[];
  /** In stored order; the import gives each a later time than the one before, so the order survives the move. */
  dismissals: ReadAlongImportLink[];
  suggestions: ReadAlongImportLink[];
  /** Keys of the stored row the store has never served (it sets them aside); they stay in the old row. */
  unreadable: string[];
  /** Pairs whose stored date is not one the database can hold: kept with the import time instead, as the store served them. */
  pairedAtReplaced: string[];
  /** Pairs whose stored language is longer than any language tag: kept with no language, which reads as Auto. */
  languageDropped: string[];
  /** What the store serves today, by kind: every one of these must be in the tables once the import is written. */
  counts: { pairs: number; dismissals: number; suggestions: number };
}

/**
 * What moving the `read_aloud_pairs_v1` row into tables would write. Pure, so it can be checked
 * before anything is written; the row itself is never changed. Everything the store serves today is
 * planned, a deleted or merged book's included: the pair prune moves or removes those afterwards, as
 * it does today. A user who is gone becomes no user.
 */
export function planReadAlongImport(raw: string | null | undefined, existing: ReadAlongImportExisting, now: Date): ReadAlongImportPlan {
  const store = parseReadAlongPairsStore(raw);
  const pairs: ReadAlongImportPair[] = [];
  const pairedAtReplaced: string[] = [];
  const languageDropped: string[] = [];
  for (const [key, entry] of Object.entries(store.pairs)) {
    const pairedAt = new Date(entry.pairedAt);
    const dated = !Number.isNaN(pairedAt.getTime()) && pairedAt.getUTCFullYear() >= 1 && pairedAt.getUTCFullYear() <= 9999;
    if (!dated) pairedAtReplaced.push(key);
    const language = entry.language && entry.language.length <= READ_ALONG_LANGUAGE_MAX ? entry.language : null;
    if (entry.language && language === null) languageDropped.push(key);
    pairs.push({
      audiobookBookId: Number(key),
      ebookBookId: entry.ebookBookId,
      ebookFileId: entry.ebookFileId,
      ebookFileHash: entry.fileHash,
      language,
      source: entry.source ?? 'manual',
      pairedBy: entry.pairedBy !== null && existing.users.has(entry.pairedBy) ? entry.pairedBy : null,
      pairedAt: dated ? pairedAt : now,
    });
  }
  const links = (lists: Record<string, number[]>): ReadAlongImportLink[] =>
    Object.entries(lists).flatMap(([key, ebookIds]) => ebookIds.map((ebookBookId) => ({ audiobookBookId: Number(key), ebookBookId })));
  const dismissals = links(store.dismissed);
  const suggestions = links(store.suggested);
  return {
    pairs,
    dismissals,
    suggestions,
    unreadable: unreadableKeys(store),
    pairedAtReplaced,
    languageDropped,
    counts: { pairs: pairs.length, dismissals: dismissals.length, suggestions: suggestions.length },
  };
}
