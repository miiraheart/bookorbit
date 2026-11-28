export const READ_ALONG_BOOK_STATES_SETTING_KEY = 'read_along_book_states_v1';
export const READ_ALONG_BOOK_STATES_VERSION = 1;

/** The flat id sets the query builder reads in SQL. */
export const READ_ALONG_BOOK_STATE_SETS = ['both', 'ready', 'paired', 'pairable'] as const;
export type ReadAlongBookStateSet = (typeof READ_ALONG_BOOK_STATE_SETS)[number];

/**
 * Read-along state for every library at once. The flat sets answer filters; the relations they
 * come from answer one user, who may see only one side of a pair.
 */
export type ReadAlongBookStatesSnapshot = Record<ReadAlongBookStateSet, number[]> & {
  version: typeof READ_ALONG_BOOK_STATES_VERSION;
  computedAt: string;
  /** Stored pairs as [audiobook, ebook, ok]. */
  pairs: [number, number, boolean][];
  /** Unflagged exact or likely suggestions with no stored pair, as [audiobook, ebook, exact]. */
  suggestions: [number, number, boolean][];
  /** Audiobook records that hold a plain EPUB of their own. */
  ownEpub: number[];
};

function isIdList(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((id) => Number.isInteger(id));
}

function isRelationList(value: unknown): value is [number, number, boolean][] {
  return (
    Array.isArray(value) &&
    value.every((item) => Array.isArray(item) && Number.isInteger(item[0]) && Number.isInteger(item[1]) && typeof item[2] === 'boolean')
  );
}

/** Null for a missing or unreadable value: the next refresh writes a fresh one. */
export function parseReadAlongBookStates(raw: string | null | undefined): ReadAlongBookStatesSnapshot | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (value?.version !== READ_ALONG_BOOK_STATES_VERSION) return null;
    if (!READ_ALONG_BOOK_STATE_SETS.every((key) => isIdList(value[key])) || !isIdList(value.ownEpub)) return null;
    if (!isRelationList(value.pairs) || !isRelationList(value.suggestions)) return null;
    return value as unknown as ReadAlongBookStatesSnapshot;
  } catch {
    return null;
  }
}
