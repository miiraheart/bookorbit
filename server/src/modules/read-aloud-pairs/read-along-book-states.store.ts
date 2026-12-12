export const READ_ALONG_BOOK_STATES_SETTING_KEY = 'read_along_book_states_v1';
/** 2: ready means a built read-along, and the flat id sets are gone: filters read the relations per user. */
export const READ_ALONG_BOOK_STATES_VERSION = 2;

/**
 * Read-along facts for every library at once. They hold no user's view: a user's states come from
 * these relations and the books that user may open, the same way in the cards and in the filters.
 */
export type ReadAlongBookStatesSnapshot = {
  version: typeof READ_ALONG_BOOK_STATES_VERSION;
  computedAt: string;
  /** Stored pairs as [audiobook, ebook, ok]. */
  pairs: [number, number, boolean][];
  /** Unflagged exact or likely suggestions with no stored pair, as [audiobook, ebook, exact]. */
  suggestions: [number, number, boolean][];
  /** Records holding a narrated EPUB: a read-along that was built. */
  built: number[];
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

/** Null for a missing, older or unreadable value: the next refresh writes a fresh one. */
export function parseReadAlongBookStates(raw: string | null | undefined): ReadAlongBookStatesSnapshot | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (value?.version !== READ_ALONG_BOOK_STATES_VERSION) return null;
    if (!isIdList(value.built) || !isRelationList(value.pairs) || !isRelationList(value.suggestions)) return null;
    return value as unknown as ReadAlongBookStatesSnapshot;
  } catch {
    return null;
  }
}
