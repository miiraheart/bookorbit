import {
  BOOK_REQUEST_MEDIA_KINDS,
  normalizeReadAlongLanguage,
  normalizeWorkToken,
  type AuthorWork,
  type BookRequestAvailability,
  type BookRequestMediaKind,
  type GoodreadsRequests,
} from '@bookorbit/types';

import { mainAuthors } from '../../common/utils/hardcover-credits.utils';
import { isMinorWork } from './author-works-filter';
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

/**
 * The title in the language this user reads the author in: the most common spelling among the
 * work's editions in that language. Hardcover's own title stands when it is already in it.
 */
export function displayTitle(book: Pick<HardcoverAuthorBook, 'title' | 'local'>, language: string | null): string {
  const titles = book.local.flatMap((edition) =>
    edition.title?.trim() && normalizeReadAlongLanguage(edition.language?.code2) === language ? [edition.title.trim()] : [],
  );
  const own = normalizeWorkToken(book.title);
  if (!language || titles.length === 0 || titles.some((title) => normalizeWorkToken(title) === own)) return book.title;
  const spellings = new Map<string, { title: string; count: number }>();
  for (const title of titles) {
    const spelling = spellings.get(normalizeWorkToken(title)) ?? { title, count: 0 };
    spelling.count += 1;
    spellings.set(normalizeWorkToken(title), spelling);
  }
  return [...spellings.values()].sort((a, b) => b.count - a.count)[0].title;
}

export interface AuthorWorkContext {
  fallbackAuthor: string;
  topReaders: number;
  language: string | null;
  /** No edition in a language this user reads: held back with the barely read works. */
  foreign: boolean;
  ownedBookIds: readonly number[];
  requests: GoodreadsRequests;
}

export function toAuthorWork(book: HardcoverAuthorBook, context: AuthorWorkContext): AuthorWork {
  const authors = mainAuthors(book.contributions);
  const readers = book.users_count ?? 0;
  const ratingCount = book.ratings_count ?? 0;
  return {
    hardcoverId: book.id,
    slug: book.slug,
    title: displayTitle(book, context.language),
    authors: authors.length > 0 ? authors : [context.fallbackAuthor],
    coverUrl: book.image?.url ?? null,
    rating: ratingCount > 0 && book.rating != null ? Math.round(book.rating * 100) / 100 : null,
    ratingCount,
    readers,
    year: book.release_year ?? null,
    seriesName: book.featured_book_series?.series?.name ?? null,
    seriesPosition: book.featured_book_series?.position ?? null,
    ownedBookIds: [...new Set(context.ownedBookIds)],
    requests: context.requests,
    minor: context.foreign || isMinorWork(readers, context.topReaders),
  };
}
