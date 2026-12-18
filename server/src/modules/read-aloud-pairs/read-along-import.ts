import type { ReadAlongPairSource } from '@bookorbit/types';

import { parseReadAlongPairsStore, unreadableKeys, type ReadAlongPairEntry } from './read-aloud-pairs-store';

/** The books, files and users that exist now, so no imported row points at a missing one. */
export interface ReadAlongImportExisting {
  books: ReadonlySet<number>;
  files: ReadonlySet<number>;
  users: ReadonlySet<number>;
}

export interface ReadAlongImportPair {
  audiobookBookId: number;
  ebookBookId: number | null;
  ebookFileId: number | null;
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

export type ReadAlongImportSkip =
  | { kind: 'pair'; audiobookBookId: number; ebookBookId: number; reason: 'audiobook-gone'; entry: ReadAlongPairEntry }
  | { kind: 'dismissal' | 'suggestion'; audiobookBookId: number; ebookBookId: number; reason: 'audiobook-gone' | 'ebook-gone' };

export interface ReadAlongImportCount {
  stored: number;
  imported: number;
  skipped: number;
  unreadable: number;
}

export interface ReadAlongImportPlan {
  pairs: ReadAlongImportPair[];
  dismissals: ReadAlongImportLink[];
  suggestions: ReadAlongImportLink[];
  skipped: ReadAlongImportSkip[];
  /** Keys of the stored row this version cannot read; they stay in the old row. */
  unreadable: string[];
  counts: { pairs: ReadAlongImportCount; dismissals: ReadAlongImportCount; suggestions: ReadAlongImportCount };
  /** Every stored entry is imported, skipped or left unread, counted against the raw row. */
  balanced: boolean;
}

/**
 * What moving the `read_aloud_pairs_v1` row into tables would write. Pure, so the counts can be
 * checked before anything is written; the row itself is never changed. A pair whose ebook, file or
 * user is gone keeps the pair with that link empty, as the row shows it today; anything naming an
 * audiobook that is gone, or a dismissal or suggestion naming a gone ebook, is skipped and reported.
 */
export function planReadAlongImport(raw: string | null | undefined, existing: ReadAlongImportExisting): ReadAlongImportPlan {
  const store = parseReadAlongPairsStore(raw);
  const plan: ReadAlongImportPlan = {
    pairs: [],
    dismissals: [],
    suggestions: [],
    skipped: [],
    unreadable: unreadableKeys(store),
    counts: { pairs: emptyCount(), dismissals: emptyCount(), suggestions: emptyCount() },
    balanced: false,
  };

  for (const [key, entry] of Object.entries(store.pairs)) {
    const audiobookBookId = Number(key);
    if (!existing.books.has(audiobookBookId)) {
      plan.skipped.push({ kind: 'pair', audiobookBookId, ebookBookId: entry.ebookBookId, reason: 'audiobook-gone', entry });
      continue;
    }
    plan.pairs.push({
      audiobookBookId,
      ebookBookId: existing.books.has(entry.ebookBookId) ? entry.ebookBookId : null,
      ebookFileId: existing.files.has(entry.ebookFileId) ? entry.ebookFileId : null,
      ebookFileHash: entry.fileHash,
      language: entry.language ?? null,
      source: entry.source ?? 'manual',
      pairedBy: entry.pairedBy !== null && existing.users.has(entry.pairedBy) ? entry.pairedBy : null,
      pairedAt: new Date(entry.pairedAt),
    });
  }
  for (const [field, kind, rows] of [
    ['dismissed', 'dismissal', plan.dismissals],
    ['suggested', 'suggestion', plan.suggestions],
  ] as const) {
    for (const [key, ebookIds] of Object.entries(store[field])) {
      const audiobookBookId = Number(key);
      for (const ebookBookId of ebookIds) {
        const reason = !existing.books.has(audiobookBookId) ? 'audiobook-gone' : !existing.books.has(ebookBookId) ? 'ebook-gone' : null;
        if (reason) plan.skipped.push({ kind, audiobookBookId, ebookBookId, reason });
        else rows.push({ audiobookBookId, ebookBookId });
      }
    }
  }

  const unread = store.unreadable ?? { pairs: {}, dismissed: {}, suggested: {} };
  plan.counts.pairs = count(plan.pairs.length, plan.skipped, 'pair', Object.keys(unread.pairs).length);
  plan.counts.dismissals = count(plan.dismissals.length, plan.skipped, 'dismissal', Object.keys(unread.dismissed).length);
  plan.counts.suggestions = count(plan.suggestions.length, plan.skipped, 'suggestion', Object.keys(unread.suggested ?? {}).length);
  const stored = rawCounts(raw);
  plan.balanced =
    plan.counts.pairs.stored === stored.pairs &&
    plan.counts.dismissals.stored === stored.dismissed &&
    plan.counts.suggestions.stored === stored.suggested;
  return plan;
}

function emptyCount(): ReadAlongImportCount {
  return { stored: 0, imported: 0, skipped: 0, unreadable: 0 };
}

function count(
  imported: number,
  skipped: readonly ReadAlongImportSkip[],
  kind: ReadAlongImportSkip['kind'],
  unreadable: number,
): ReadAlongImportCount {
  const skippedCount = skipped.filter((skip) => skip.kind === kind).length;
  return { stored: imported + skippedCount + unreadable, imported, skipped: skippedCount, unreadable };
}

/** Entries in the raw row, counted without the parser: a pair per key, a dismissal or suggestion per listed ebook, an unreadable list as one. */
function rawCounts(raw: string | null | undefined): { pairs: number; dismissed: number; suggested: number } {
  // The store parser has already refused a row that is not a JSON object of a known version.
  const value: Record<string, unknown> = raw && raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {};
  const lists = (field: unknown) =>
    Object.values(isObject(field) ? field : {}).reduce<number>((total, ids) => total + (Array.isArray(ids) ? ids.length : 1), 0);
  return {
    pairs: Object.keys(isObject(value.pairs) ? value.pairs : {}).length,
    dismissed: lists(value.dismissed),
    suggested: lists(value.suggested),
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
