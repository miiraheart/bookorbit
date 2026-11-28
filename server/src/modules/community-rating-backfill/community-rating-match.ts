import type { MetadataCandidate } from '@bookorbit/types';

import { normalizeMetadataIsbn } from '../../common/text-match/isbn-normalize';
import { mainTitlePart, normalizeTitleText } from '../../common/text-match/title-match';
import { matchesTitleAndAuthor } from '../hardcover/hardcover-title-author-match';

export type CommunityRatingMatchMethod = 'id' | 'isbn' | 'title';

export interface CommunityRatingBook {
  id: number;
  title: string;
  authors: string[];
  isbns: string[];
}

export interface CommunityRatingValue {
  rating: number;
  ratingCount: number;
  matchedTitle: string;
  matchedAuthors: string[];
  sourceUrl: string | null;
}

/** A rating nobody voted for says nothing about the book, so it is never stored. */
export function ratingOf(candidate: MetadataCandidate | null | undefined): CommunityRatingValue | null {
  if (!candidate) return null;
  const { communityRating: rating, communityRatingCount: ratingCount } = candidate;
  if (typeof rating !== 'number' || typeof ratingCount !== 'number' || ratingCount < 1 || rating <= 0) return null;
  return {
    rating,
    ratingCount,
    matchedTitle: candidate.title ?? '',
    matchedAuthors: candidate.authors ?? [],
    sourceUrl: candidate.sourceUrl ?? null,
  };
}

function titleForms(title: string): string[] {
  return [...new Set([title, mainTitlePart(title)].map((form) => form.trim()).filter(Boolean))];
}

/** The candidate is this book: same title (with or without its subtitle) and one shared author. */
export function sameWork(book: CommunityRatingBook, candidate: MetadataCandidate): boolean {
  const identity = {
    title: candidate.title,
    subtitle: candidate.subtitle,
    cached_contributors: (candidate.authors ?? []).map((name) => ({ name })),
  };
  const localForms = titleForms(book.title);
  const candidateMain = { ...identity, title: mainTitlePart(candidate.title ?? ''), subtitle: null };
  return book.authors.some((author) =>
    localForms.some((form) => matchesTitleAndAuthor(identity, form, author) || matchesTitleAndAuthor(candidateMain, form, author)),
  );
}

function sharesIsbn(book: CommunityRatingBook, candidate: MetadataCandidate): boolean {
  const wanted = new Set(book.isbns.map((isbn) => normalizeMetadataIsbn(isbn)).filter(Boolean));
  return [candidate.isbn10, candidate.isbn13].some((isbn) => wanted.has(normalizeMetadataIsbn(isbn)));
}

/**
 * An ISBN hit still has to look like the book: stored ISBNs are sometimes a box set's or another
 * edition bundle's, and a wrong rating is worse than none. One shared author or the same main title
 * is enough here, because the ISBN already narrowed the answer to one record.
 */
export function pickByIsbn(book: CommunityRatingBook, candidates: readonly MetadataCandidate[]): MetadataCandidate | null {
  const wantedTitle = normalizeTitleText(mainTitlePart(book.title));
  const hit = candidates.find((candidate) => {
    if (!sharesIsbn(book, candidate)) return false;
    if (sameWork(book, candidate)) return true;
    return Boolean(wantedTitle) && normalizeTitleText(mainTitlePart(candidate.title ?? '')) === wantedTitle;
  });
  return hit ?? null;
}

/** Among records that are the same work, the one most people rated is the canonical one. */
export function pickByTitle(book: CommunityRatingBook, candidates: readonly MetadataCandidate[]): MetadataCandidate | null {
  const matches = candidates.filter((candidate) => sameWork(book, candidate) && ratingOf(candidate));
  matches.sort((a, b) => (b.communityRatingCount ?? 0) - (a.communityRatingCount ?? 0));
  return matches[0] ?? null;
}
