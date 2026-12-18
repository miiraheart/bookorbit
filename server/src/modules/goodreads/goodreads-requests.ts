import {
  BOOK_REQUEST_MEDIA_KINDS,
  isBookRequestMediaKind,
  type BookRequestStatus,
  type GoodreadsRequestState,
  type GoodreadsRequests,
  type GoodreadsShelfRow,
  type GoodreadsStoredItem,
} from '@bookorbit/types';

export interface RequestRow {
  id: number;
  status: string;
  providerId: string | null;
  mediaKind: string;
  selfServe?: boolean;
}

/** Rows newest first: the first one seen per book and kind wins. A retired comic request stands for the ebook. Books are told apart by `keyOf`, the provider id by default. */
export function groupRequests<Row extends RequestRow>(
  rows: readonly Row[],
  keyOf: (row: Row) => string | null = (row) => row.providerId,
): Map<string, GoodreadsRequests> {
  const found = new Map<string, GoodreadsRequests>();
  for (const row of rows) {
    const key = keyOf(row);
    if (!key) continue;
    const kind = isBookRequestMediaKind(row.mediaKind) ? row.mediaKind : 'ebook';
    const entry = found.get(key) ?? {};
    entry[kind] ??= { id: row.id, status: row.status as BookRequestStatus, ...(row.selfServe ? { selfServe: true } : {}) };
    found.set(key, entry);
  }
  return found;
}

/** Requests are filed under the Goodreads book id; a row without one uses its key. */
export function requestKey(item: Pick<GoodreadsStoredItem, 'goodreadsId' | 'key'>): string {
  return item.goodreadsId ?? item.key;
}

export function shelfRow(item: GoodreadsStoredItem, requests: ReadonlyMap<string, GoodreadsRequests>, isNew: boolean): GoodreadsShelfRow {
  const found = requests.get(requestKey(item)) ?? {};
  return { ...item, isNew, request: newestRequest(found), requests: found };
}

export function newestRequest(requests: GoodreadsRequests): GoodreadsRequestState | null {
  let newest: GoodreadsRequestState | null = null;
  for (const kind of BOOK_REQUEST_MEDIA_KINDS) {
    const state = requests[kind];
    if (state && (!newest || state.id > newest.id)) newest = state;
  }
  return newest;
}
