import {
  BOOK_REQUEST_MEDIA_KINDS,
  GOODREADS_OWN_SOURCE_ID,
  GOODREADS_PROVIDER_KEY,
  type BookRequestAvailability,
  type BookRequestAvailabilityQuery,
  type BookRequestMediaKind,
  type GoodreadsRequests,
  type GoodreadsShelfItem,
} from '@bookorbit/types';

import { mergeRequests } from '../author-works/author-works-rows';
import { bareTitle, type ItemOwnership } from './discover-rows';
import { DISCOVER_SOURCE_TITLE, type StoredDiscoverItem } from './discover.repository';

export interface AvailabilityIndex {
  goodreadsId: string;
  mediaKind: BookRequestMediaKind;
}

/**
 * Two questions per book, one per medium, in the book's own language. A book a store listed by ISBN,
 * with no Goodreads book, is asked about by that ISBN, title and author: the way it is requested.
 */
export function availabilityQueries(items: readonly StoredDiscoverItem[]): { index: AvailabilityIndex[]; queries: BookRequestAvailabilityQuery[] } {
  const index: AvailabilityIndex[] = [];
  const queries: BookRequestAvailabilityQuery[] = [];
  for (const item of items) {
    for (const mediaKind of BOOK_REQUEST_MEDIA_KINDS) {
      index.push({ goodreadsId: item.goodreadsId, mediaKind });
      queries.push({
        title: bareTitle(item.title),
        author: item.authors[0] ?? null,
        mediaKind,
        ...(item.source === DISCOVER_SOURCE_TITLE
          ? { isbn13: item.frIsbn13, providerKey: null, providerId: null }
          : { isbn13: null, providerKey: GOODREADS_PROVIDER_KEY, providerId: item.goodreadsId }),
        language: item.language,
      });
    }
  }
  return { index, queries };
}

/**
 * The copies the request module is certain of (same edition id or ISBN; a title alike is never ownership),
 * plus the copies the Goodreads sync already matched, plus her own requests.
 */
export function foldOwnership(
  index: readonly AvailabilityIndex[],
  answers: readonly BookRequestAvailability[],
  shelfBookIds: ReadonlyMap<string, number[]>,
  ownRequests: ReadonlyMap<string, GoodreadsRequests>,
): Map<string, ItemOwnership> {
  const folded = new Map<string, ItemOwnership & { active: GoodreadsRequests }>();
  const entryOf = (goodreadsId: string) => {
    let entry = folded.get(goodreadsId);
    if (!entry) {
      entry = { bookIds: [...(shelfBookIds.get(goodreadsId) ?? [])], holdings: null, checking: false, requests: {}, active: {} };
      folded.set(goodreadsId, entry);
    }
    return entry;
  };
  index.forEach((query, position) => {
    const answer = answers[position];
    const entry = entryOf(query.goodreadsId);
    if (!answer) return;
    if (answer.ownedBookId !== null && !entry.bookIds.includes(answer.ownedBookId)) entry.bookIds.push(answer.ownedBookId);
    if (answer.existingRequestId !== null && answer.existingRequestStatus !== null) {
      entry.active[query.mediaKind] ??= { id: answer.existingRequestId, status: answer.existingRequestStatus };
    }
  });
  const result = new Map<string, ItemOwnership>();
  for (const [goodreadsId, { active, ...entry }] of folded) {
    result.set(goodreadsId, { ...entry, requests: mergeRequests(ownRequests.get(goodreadsId), active) });
  }
  return result;
}

/** From the stored Goodreads snapshot: library copies per Goodreads id, and the copies on her own "read" shelf. */
export function readSnapshot(data: Record<string, unknown> | null): { bookIdsByGoodreadsId: Map<string, number[]>; readBookIds: number[] } {
  const items = Array.isArray(data?.items) ? (data.items as Partial<GoodreadsShelfItem & { source: string }>[]) : [];
  const bookIdsByGoodreadsId = new Map<string, number[]>();
  const read = new Set<number>();
  for (const item of items) {
    const bookIds = Array.isArray(item.bookIds) ? item.bookIds.filter((id): id is number => Number.isInteger(id)) : [];
    if (bookIds.length === 0) continue;
    if (item.goodreadsId)
      bookIdsByGoodreadsId.set(item.goodreadsId, [...new Set([...(bookIdsByGoodreadsId.get(item.goodreadsId) ?? []), ...bookIds])]);
    if ((item.source ?? GOODREADS_OWN_SOURCE_ID) === GOODREADS_OWN_SOURCE_ID && item.shelves?.includes('read')) bookIds.forEach((id) => read.add(id));
  }
  return { bookIdsByGoodreadsId, readBookIds: [...read] };
}
