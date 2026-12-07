import { compareWorkKeys, type WorkKeys } from './work-match-keys';
import type { WorkBookRow } from './work-match.repository';
import { confidenceOf, mediaOf, rowKeys, type WorkMatchConfidence, type WorkMatchReason } from './work-match.service';

/** An ebook and an audiobook of the same work that no book link joins yet. */
export interface UnlinkedWorkPair {
  ebook: WorkBookRow;
  audiobook: WorkBookRow;
  /** `certain`: shared ISBN or provider id. `probable`: same title and a shared author surname only. */
  confidence: WorkMatchConfidence;
  matchedOn: Exclude<WorkMatchReason, 'link'>;
}

const REASON_ORDER = { isbn: 0, provider: 1, title: 2 } as const;

/** Every key a match could rest on, so only books sharing one are compared. Titles go in by whole title and by head. */
function bucketKeys(keys: WorkKeys): string[] {
  return [
    ...[...keys.isbn13s].map((isbn) => `isbn:${isbn}`),
    ...[...keys.providerIds].map((id) => `provider:${id}`),
    ...(keys.title ? [`title:${keys.title.full}`, ...(keys.title.head ? [`title:${keys.title.head}`] : [])] : []),
  ];
}

function comparePairs(left: UnlinkedWorkPair, right: UnlinkedWorkPair): number {
  if (left.confidence !== right.confidence) return left.confidence === 'certain' ? -1 : 1;
  return (
    REASON_ORDER[left.matchedOn] - REASON_ORDER[right.matchedOn] ||
    left.audiobook.bookId - right.audiobook.bookId ||
    left.ebook.bookId - right.ebook.bookId
  );
}

/**
 * The ebook and audiobook records of one work that sit apart: every pair the shared matcher calls
 * the same work, one holding an ebook and the other an audiobook, not already in one link group.
 * A book holding both media is never paired with itself, and each pair is reported once.
 */
export function findUnlinkedWorkPairs(rows: ReadonlyArray<WorkBookRow>): UnlinkedWorkPair[] {
  const keys = new Map(rows.map((row) => [row.bookId, rowKeys(row)]));
  const ebooksByKey = new Map<string, WorkBookRow[]>();
  for (const row of rows) {
    if (!mediaOf(row).includes('ebook')) continue;
    for (const key of bucketKeys(keys.get(row.bookId)!)) ebooksByKey.set(key, [...(ebooksByKey.get(key) ?? []), row]);
  }

  const pairs = new Map<string, UnlinkedWorkPair>();
  const audiobooks = rows.filter((row) => mediaOf(row).includes('audiobook')).sort((left, right) => left.bookId - right.bookId);
  for (const audiobook of audiobooks) {
    const audiobookKeys = keys.get(audiobook.bookId)!;
    const candidates = new Set(bucketKeys(audiobookKeys).flatMap((key) => ebooksByKey.get(key) ?? []));
    for (const ebook of candidates) {
      if (ebook.bookId === audiobook.bookId) continue;
      if (audiobook.linkGroupId !== null && audiobook.linkGroupId === ebook.linkGroupId) continue;
      const pairKey = [audiobook.bookId, ebook.bookId].sort((left, right) => left - right).join(':');
      if (pairs.has(pairKey)) continue;
      const matchedOn = compareWorkKeys(audiobookKeys, keys.get(ebook.bookId)!);
      if (matchedOn) pairs.set(pairKey, { ebook, audiobook, confidence: confidenceOf(matchedOn), matchedOn });
    }
  }
  return [...pairs.values()].sort(comparePairs);
}
