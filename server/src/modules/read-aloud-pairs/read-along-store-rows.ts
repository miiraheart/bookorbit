import type { NewReadAlongPairRow, ReadAlongPairRow } from '../../db/schema';
import { emptyReadAlongPairsStore, type ReadAlongPairEntry, type ReadAlongPairsStore } from './read-aloud-pairs-store';

export type { ReadAlongPairRow };

export interface ReadAlongLinkRow {
  audiobookBookId: number;
  ebookBookId: number;
}

export interface ReadAlongStoreChanges {
  upsertPairs: NewReadAlongPairRow[];
  deletePairs: number[];
  addDismissals: ReadAlongLinkRow[];
  removeDismissals: ReadAlongLinkRow[];
  addSuggestions: ReadAlongLinkRow[];
  removeSuggestions: ReadAlongLinkRow[];
}

/** The tables as the pairs store every caller reads, so moving the storage changes no caller. */
export function storeFromRows(
  pairs: readonly ReadAlongPairRow[],
  dismissals: readonly ReadAlongLinkRow[],
  suggestions: readonly ReadAlongLinkRow[],
): ReadAlongPairsStore {
  const store = emptyReadAlongPairsStore();
  for (const row of pairs) {
    store.pairs[String(row.audiobookBookId)] = {
      ebookBookId: row.ebookBookId,
      ebookFileId: row.ebookFileId,
      fileHash: row.ebookFileHash,
      pairedAt: row.pairedAt.toISOString(),
      pairedBy: row.pairedBy,
      source: row.source,
      language: row.language,
    };
  }
  for (const [rows, target] of [
    [dismissals, store.dismissed],
    [suggestions, store.suggested],
  ] as const) {
    for (const link of rows) (target[String(link.audiobookBookId)] ??= []).push(link.ebookBookId);
  }
  return store;
}

function pairRow(audiobookBookId: number, entry: ReadAlongPairEntry): NewReadAlongPairRow {
  return {
    audiobookBookId,
    ebookBookId: entry.ebookBookId,
    ebookFileId: entry.ebookFileId,
    ebookFileHash: entry.fileHash,
    language: entry.language ?? null,
    source: entry.source ?? 'manual',
    pairedBy: entry.pairedBy,
    pairedAt: new Date(entry.pairedAt),
  };
}

function samePair(a: ReadAlongPairEntry, b: ReadAlongPairEntry): boolean {
  return JSON.stringify(pairRow(0, a)) === JSON.stringify(pairRow(0, b));
}

function links(lists: Record<string, number[]>): Map<string, ReadAlongLinkRow> {
  const found = new Map<string, ReadAlongLinkRow>();
  for (const [key, ebookIds] of Object.entries(lists)) {
    for (const ebookBookId of ebookIds) found.set(`${key}:${ebookBookId}`, { audiobookBookId: Number(key), ebookBookId });
  }
  return found;
}

function added(before: Map<string, ReadAlongLinkRow>, after: Map<string, ReadAlongLinkRow>): ReadAlongLinkRow[] {
  return [...after].filter(([key]) => !before.has(key)).map(([, link]) => link);
}

/** The rows to write so the tables hold `after`, given that they held `before`. */
export function diffReadAlongStores(before: ReadAlongPairsStore, after: ReadAlongPairsStore): ReadAlongStoreChanges {
  const upsertPairs = Object.entries(after.pairs)
    .filter(([key, entry]) => !before.pairs[key] || !samePair(before.pairs[key], entry))
    .map(([key, entry]) => pairRow(Number(key), entry));
  const deletePairs = Object.keys(before.pairs)
    .filter((key) => !after.pairs[key])
    .map(Number);
  const [dismissedBefore, dismissedAfter] = [links(before.dismissed), links(after.dismissed)];
  const [suggestedBefore, suggestedAfter] = [links(before.suggested), links(after.suggested)];
  return {
    upsertPairs,
    deletePairs,
    addDismissals: added(dismissedBefore, dismissedAfter),
    removeDismissals: added(dismissedAfter, dismissedBefore),
    addSuggestions: added(suggestedBefore, suggestedAfter),
    removeSuggestions: added(suggestedAfter, suggestedBefore),
  };
}
