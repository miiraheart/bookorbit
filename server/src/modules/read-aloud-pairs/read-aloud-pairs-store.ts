import { InternalServerErrorException } from '@nestjs/common';
import type { ReadAlongPair, ReadAlongPairSource } from '@bookorbit/types';

export const READ_ALOUD_PAIRS_SETTING_KEY = 'read_aloud_pairs_v1';
export const READ_ALOUD_PAIRS_STORE_VERSION = 1;

export type ReadAlongPairEntry = {
  ebookBookId: number;
  ebookFileId: number;
  fileHash: string | null;
  pairedAt: string;
  pairedBy: number | null;
  source?: ReadAlongPairSource;
  language?: string | null;
};

export type ReadAlongPairsStore = {
  version: typeof READ_ALOUD_PAIRS_STORE_VERSION;
  pairs: Record<string, ReadAlongPairEntry>;
  dismissed: Record<string, number[]>;
  /**
   * Ebooks put forward for an audiobook by something other than the live matcher, such as a request
   * import that found the same title by an author of the same surname. Shown as candidates until
   * the audiobook is paired or the ebook dismissed.
   */
  suggested: Record<string, number[]>;
  /** Entries this version cannot read, kept as stored and written back unchanged. */
  unreadable?: { pairs: Record<string, unknown>; dismissed: Record<string, unknown>; suggested?: Record<string, unknown> };
};

export function emptyReadAlongPairsStore(): ReadAlongPairsStore {
  return { version: READ_ALOUD_PAIRS_STORE_VERSION, pairs: {}, dismissed: {}, suggested: {} };
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function parseEntry(value: unknown): ReadAlongPairEntry | null {
  if (!value || typeof value !== 'object') return null;
  const entry = value as Record<string, unknown>;
  if (!isPositiveInt(entry.ebookBookId) || !isPositiveInt(entry.ebookFileId) || typeof entry.pairedAt !== 'string') return null;
  return {
    ebookBookId: entry.ebookBookId,
    ebookFileId: entry.ebookFileId,
    fileHash: typeof entry.fileHash === 'string' && entry.fileHash ? entry.fileHash : null,
    pairedAt: entry.pairedAt,
    pairedBy: isPositiveInt(entry.pairedBy) ? entry.pairedBy : null,
    source: entry.source === 'accepted' ? 'accepted' : 'manual',
    language: typeof entry.language === 'string' && entry.language ? entry.language : null,
  };
}

/** Names a stored version without converting an unknown object, which could itself throw. */
function describeVersion(version: unknown): string {
  return typeof version === 'number' || typeof version === 'string' ? String(version) : typeof version;
}

/** A refusal that tells callers only that the pairs could not be read; the reason, with the setting key, is kept for the log. */
export class UnreadablePairsStoreError extends InternalServerErrorException {
  constructor(readonly detail: string) {
    super('Read-along pairs could not be read');
  }
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new UnreadablePairsStoreError(`${READ_ALOUD_PAIRS_SETTING_KEY} is not valid JSON`);
  }
}

/**
 * Throws on a value it cannot read instead of starting empty: the next write would otherwise save
 * an empty store over every pair.
 */
export function parseReadAlongPairsStore(raw: string | null | undefined): ReadAlongPairsStore {
  if (raw === null || raw === undefined || raw.trim() === '') return emptyReadAlongPairsStore();
  const parsed = parseJson(raw);
  if (!parsed || typeof parsed !== 'object') throw new UnreadablePairsStoreError(`${READ_ALOUD_PAIRS_SETTING_KEY} is not an object`);
  const value = parsed as Record<string, unknown>;
  if (value.version !== READ_ALOUD_PAIRS_STORE_VERSION)
    throw new UnreadablePairsStoreError(`${READ_ALOUD_PAIRS_SETTING_KEY} has unsupported version ${describeVersion(value.version)}`);

  const store = emptyReadAlongPairsStore();
  const unreadable = { pairs: {} as Record<string, unknown>, dismissed: {} as Record<string, unknown>, suggested: {} as Record<string, unknown> };
  for (const [audioId, entry] of Object.entries((value.pairs ?? {}) as Record<string, unknown>)) {
    const parsedEntry = parseEntry(entry);
    if (isPositiveInt(Number(audioId)) && parsedEntry) store.pairs[audioId] = parsedEntry;
    else unreadable.pairs[audioId] = entry;
  }
  for (const field of ['dismissed', 'suggested'] as const) {
    for (const [audioId, ids] of Object.entries((value[field] ?? {}) as Record<string, unknown>)) {
      const list = Array.isArray(ids) ? [...new Set(ids.filter(isPositiveInt))] : [];
      if (isPositiveInt(Number(audioId)) && list.length > 0) store[field][audioId] = list;
      else if (!Array.isArray(ids) || !isPositiveInt(Number(audioId))) unreadable[field][audioId] = ids;
    }
  }
  if (Object.values(unreadable).some((entries) => Object.keys(entries).length > 0)) store.unreadable = unreadable;
  return store;
}

/** The keys a read set aside, for a warning. */
export function unreadableKeys(store: ReadAlongPairsStore): string[] {
  return [
    ...Object.keys(store.unreadable?.pairs ?? {}),
    ...Object.keys(store.unreadable?.dismissed ?? {}).map((key) => `dismissed:${key}`),
    ...Object.keys(store.unreadable?.suggested ?? {}).map((key) => `suggested:${key}`),
  ];
}

export function serializeReadAlongPairsStore(store: ReadAlongPairsStore): string {
  const kept = store.unreadable ?? { pairs: {}, dismissed: {} };
  return JSON.stringify({
    version: store.version,
    pairs: { ...kept.pairs, ...store.pairs },
    dismissed: { ...kept.dismissed, ...store.dismissed },
    suggested: { ...kept.suggested, ...store.suggested },
  });
}

export function toReadAlongPair(audiobookBookId: number, entry: ReadAlongPairEntry): ReadAlongPair {
  return {
    audiobookBookId,
    ebookBookId: entry.ebookBookId,
    ebookFileId: entry.ebookFileId,
    fileHash: entry.fileHash,
    source: entry.source ?? 'manual',
    language: entry.language ?? null,
    pairedAt: entry.pairedAt,
    pairedBy: entry.pairedBy,
  };
}

export function setReadAlongPair(store: ReadAlongPairsStore, audiobookBookId: number, entry: ReadAlongPairEntry): void {
  store.pairs[String(audiobookBookId)] = entry;
}

export function removeReadAlongPair(store: ReadAlongPairsStore, audiobookBookId: number): ReadAlongPairEntry | null {
  const key = String(audiobookBookId);
  const existing = store.pairs[key] ?? null;
  delete store.pairs[key];
  return existing;
}

export function dismissReadAlongCandidate(store: ReadAlongPairsStore, audiobookBookId: number, ebookBookId: number): void {
  const key = String(audiobookBookId);
  const current = store.dismissed[key] ?? [];
  if (!current.includes(ebookBookId)) store.dismissed[key] = [...current, ebookBookId];
}

export function undismissReadAlongCandidate(store: ReadAlongPairsStore, audiobookBookId: number, ebookBookId: number): boolean {
  const key = String(audiobookBookId);
  const current = store.dismissed[key] ?? [];
  if (!current.includes(ebookBookId)) return false;
  const next = current.filter((id) => id !== ebookBookId);
  if (next.length > 0) store.dismissed[key] = next;
  else delete store.dismissed[key];
  return true;
}

export function dismissedFor(store: ReadAlongPairsStore, audiobookBookId: number): number[] {
  return store.dismissed[String(audiobookBookId)] ?? [];
}

/** Puts an ebook forward for an audiobook. False when it is already put forward or was dismissed. */
export function suggestReadAlongCandidate(store: ReadAlongPairsStore, audiobookBookId: number, ebookBookId: number): boolean {
  const key = String(audiobookBookId);
  const current = store.suggested[key] ?? [];
  if (current.includes(ebookBookId) || dismissedFor(store, audiobookBookId).includes(ebookBookId)) return false;
  store.suggested[key] = [...current, ebookBookId];
  return true;
}

export function suggestedFor(store: ReadAlongPairsStore, audiobookBookId: number): number[] {
  return store.suggested[String(audiobookBookId)] ?? [];
}

/** A pair taken out with its audiobook record, kept whole so the log line can put it back. */
export type PrunedReadAlongPair = ReadAlongPairEntry & { audiobookBookId: number };

/** What became of an audiobook record a stored key names: there still, merged into another, or gone. */
export type AudiobookRecordFate = { exists: boolean; mergedInto: number | null };

/**
 * Takes the entries of audiobook records that no longer exist out of the store. A merged record's
 * pair moves to the book it was merged into, unless that book already has one, and its dismissals
 * go with it; anything else of a deleted record is removed. Keys it has no fate for are left alone.
 */
export function pruneGoneAudiobooks(
  store: ReadAlongPairsStore,
  fates: ReadonlyMap<number, AudiobookRecordFate>,
): { removed: PrunedReadAlongPair[]; moved: [number, number][] } {
  const removed: PrunedReadAlongPair[] = [];
  const moved: [number, number][] = [];
  const keys = new Set([...Object.keys(store.pairs), ...Object.keys(store.dismissed), ...Object.keys(store.suggested)]);
  for (const key of keys) {
    const fate = fates.get(Number(key));
    if (!fate || fate.exists) continue;
    const target = fate.mergedInto !== null && fates.get(fate.mergedInto)?.exists !== false ? fate.mergedInto : null;
    const entry = store.pairs[key];
    // An entry this version cannot read at the target is kept as stored, so it counts as taken.
    const targetTaken = target !== null && (store.pairs[String(target)] !== undefined || store.unreadable?.pairs[String(target)] !== undefined);
    const targetDismissalsUnreadable = target !== null && store.unreadable?.dismissed[String(target)] !== undefined;
    if (entry && target !== null && !targetTaken && entry.ebookBookId !== target) {
      store.pairs[String(target)] = entry;
      moved.push([Number(key), target]);
    } else if (entry) {
      removed.push({ ...entry, audiobookBookId: Number(key) });
    }
    if (target !== null && !targetDismissalsUnreadable)
      for (const ebookBookId of store.dismissed[key] ?? []) dismissReadAlongCandidate(store, target, ebookBookId);
    delete store.pairs[key];
    delete store.dismissed[key];
    delete store.suggested[key];
  }
  return { removed, moved };
}
