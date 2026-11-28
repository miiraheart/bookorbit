import {
  BOOK_REQUEST_MEDIA_KINDS,
  type AuthorWork,
  type BookRequestAvailability,
  type BookRequestMediaKind,
  type GoodreadsRequests,
} from '@bookorbit/types';

import { isMinorWork, mainAuthors } from './author-works-filter';
import type { HardcoverAuthorBook } from './hardcover-author.client';

export interface WorkAvailabilityQuery {
  workId: number;
  mediaKind: BookRequestMediaKind;
}

export interface WorkAvailability {
  ownedBookIds: number[];
  active: GoodreadsRequests;
}

/** Folds the answers for every spelling and media kind of a work into one entry per work. */
export function foldAvailability(
  queries: readonly WorkAvailabilityQuery[],
  answers: readonly BookRequestAvailability[],
): Map<number, WorkAvailability> {
  const folded = new Map<number, WorkAvailability>();
  queries.forEach((query, index) => {
    const answer = answers[index];
    if (!answer) return;
    const entry = folded.get(query.workId) ?? { ownedBookIds: [], active: {} };
    if (answer.ownedBookId !== null && !entry.ownedBookIds.includes(answer.ownedBookId)) entry.ownedBookIds.push(answer.ownedBookId);
    if (answer.existingRequestId !== null && answer.existingRequestStatus !== null) {
      entry.active[query.mediaKind] ??= { id: answer.existingRequestId, status: answer.existingRequestStatus };
    }
    folded.set(query.workId, entry);
  });
  return folded;
}

/** Her own request filed from this row wins: it carries the self-serve flag. Any other live request for the work fills the gap. */
export function mergeRequests(own: GoodreadsRequests | undefined, active: GoodreadsRequests | undefined): GoodreadsRequests {
  const merged: GoodreadsRequests = {};
  for (const kind of BOOK_REQUEST_MEDIA_KINDS) {
    const state = own?.[kind] ?? active?.[kind];
    if (state) merged[kind] = state;
  }
  return merged;
}

export function toAuthorWork(
  book: HardcoverAuthorBook,
  fallbackAuthor: string,
  topReaders: number,
  ownedBookIds: readonly number[],
  requests: GoodreadsRequests,
): AuthorWork {
  const authors = mainAuthors(book.contributions);
  const readers = book.users_count ?? 0;
  const ratingCount = book.ratings_count ?? 0;
  return {
    hardcoverId: book.id,
    slug: book.slug,
    title: book.title,
    authors: authors.length > 0 ? authors : [fallbackAuthor],
    coverUrl: book.image?.url ?? null,
    rating: ratingCount > 0 && book.rating != null ? Math.round(book.rating * 100) / 100 : null,
    ratingCount,
    readers,
    year: book.release_year ?? null,
    seriesName: book.featured_book_series?.series?.name ?? null,
    seriesPosition: book.featured_book_series?.position ?? null,
    ownedBookIds: [...new Set(ownedBookIds)],
    requests,
    minor: isMinorWork(readers, topReaders),
  };
}
