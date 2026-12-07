import { Injectable } from '@nestjs/common';
import { BOOK_REQUEST_FORMATS_BY_MEDIA_KIND, BOOK_REQUEST_MEDIA_KINDS, type BookRequestMediaKind, type ContentFilterRules } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import {
  compareWorkKeys,
  editionAgreement,
  mergeWorkKeys,
  workKeys,
  workProbe,
  type EditionAgreement,
  type WorkIdentityInput,
  type WorkKeys,
} from './work-match-keys';
import { WorkMatchRepository, type WorkBookRow, type WorkVisibility } from './work-match.repository';

export type { WorkVisibility } from './work-match.repository';
export type { WorkIdentityInput } from './work-match-keys';

export type WorkMatchConfidence = 'certain' | 'probable';
export type WorkMatchReason = 'isbn' | 'provider' | 'link' | 'work' | 'title';

export interface SameWorkQuery {
  identity: WorkIdentityInput;
  /**
   * Books this identity is read from, such as the book a request was made on. Their own ISBNs,
   * provider ids, title and authors join the identity, books linked to them match as `certain`,
   * and they are never returned themselves. Books the viewer cannot see are ignored.
   */
  fromBookIds?: number[];
  /** Only books holding this medium are returned. Null or absent: any medium. */
  medium?: BookRequestMediaKind | null;
  excludeBookIds?: number[];
}

export interface SameWorkMatch {
  bookId: number;
  libraryId: number;
  /**
   * `certain`: a shared ISBN, edition id or existing link, with both sides stating the same language
   * and nothing setting the editions apart. `probable`: anything weaker, which is only ever a hint:
   * a shared work id, the same title and a shared author surname, or a certain reason with a language
   * unknown on either side.
   */
  confidence: WorkMatchConfidence;
  matchedOn: WorkMatchReason;
  /** For `link`: the book whose link group this one was reached through. */
  viaBookId: number | null;
  /** The media this book holds, judged by its content files. */
  media: BookRequestMediaKind[];
}

/** A present book as the matcher reads it, for a caller that weighs a match against a rule of its own. */
export interface WorkBook {
  bookId: number;
  libraryId: number;
  title: string | null;
  subtitle: string | null;
  authors: string[];
  language: string | null;
  abridged: boolean;
  media: BookRequestMediaKind[];
}

const REASON_ORDER: Record<WorkMatchReason, number> = { isbn: 0, provider: 1, link: 2, work: 3, title: 4 };

/** A matcher row reduced to the keys it is compared on. */
export function rowKeys(row: WorkBookRow): WorkKeys {
  return workKeys({
    isbns: [row.isbn13, row.isbn10],
    providerIds: row.providerIds,
    title: row.title,
    subtitle: row.subtitle,
    authors: row.authors,
    language: row.language,
    abridged: row.abridged,
  });
}

/** The media a matcher row holds, judged by its content files. */
export function mediaOf(row: WorkBookRow): BookRequestMediaKind[] {
  return BOOK_REQUEST_MEDIA_KINDS.filter((kind) => BOOK_REQUEST_FORMATS_BY_MEDIA_KIND[kind].some((format) => row.formats.includes(format)));
}

/** Only an edition-level reason, with the languages known and equal and the editions alike, is certain. */
export function confidenceOf(reason: WorkMatchReason, agreement: EditionAgreement): WorkMatchConfidence {
  return (reason === 'isbn' || reason === 'provider' || reason === 'link') && agreement === 'same' ? 'certain' : 'probable';
}

function stronger(left: SameWorkMatch, right: SameWorkMatch): SameWorkMatch {
  if (left.confidence !== right.confidence) return left.confidence === 'certain' ? left : right;
  return REASON_ORDER[left.matchedOn] <= REASON_ORDER[right.matchedOn] ? left : right;
}

function compareMatches(left: SameWorkMatch, right: SameWorkMatch): number {
  if (left.confidence !== right.confidence) return left.confidence === 'certain' ? -1 : 1;
  return REASON_ORDER[left.matchedOn] - REASON_ORDER[right.matchedOn] || left.bookId - right.bookId;
}

/**
 * The visibility a user's lookup runs under: the libraries they reach and, unless they are a
 * superuser or the caller says otherwise, the content filters that hide books from them.
 */
export function workVisibilityFor(
  user: Pick<RequestUser, 'isSuperuser' | 'contentFilters'>,
  libraryIds: number[] | null,
  options: { ignoreContentFilters?: boolean } = {},
): WorkVisibility {
  if (user.isSuperuser || options.ignoreContentFilters) return { libraryIds };
  const rules = user.contentFilters ?? ({} as Partial<ContentFilterRules>);
  return {
    libraryIds,
    contentFilters: {
      ...rules,
      includeTagIds: rules.includeTagIds ?? [],
      excludeTagIds: rules.excludeTagIds ?? [],
      includeGenreIds: rules.includeGenreIds ?? [],
      excludeGenreIds: rules.excludeGenreIds ?? [],
    },
  };
}

/**
 * Finds the books on the shelf that are the same work as an identity: by ISBN, by provider id, by
 * an existing book link, or by title plus a shared author surname. Only edition-level evidence in
 * one stated language is certain; everything else is probable and must never settle anything alone. One matcher for every caller, so
 * "do we already have this" gets one answer whether it is asked at request time, on a book's page,
 * at import or in a backfill.
 */
@Injectable()
export class WorkMatchService {
  constructor(private readonly repo: WorkMatchRepository) {}

  /** The given books as the matcher reads them, in one query. */
  async describeBooks(bookIds: number[], visibility: WorkVisibility): Promise<WorkBook[]> {
    const rows = await this.repo.findBooks([...new Set(bookIds)], visibility);
    return rows.map((row) => ({
      bookId: row.bookId,
      libraryId: row.libraryId,
      title: row.title,
      subtitle: row.subtitle,
      authors: row.authors,
      language: row.language,
      abridged: row.abridged,
      media: mediaOf(row),
    }));
  }

  async findSameWorkBooks(query: SameWorkQuery, visibility: WorkVisibility): Promise<SameWorkMatch[]> {
    const [matches] = await this.findSameWorkBooksMany([query], visibility);
    return matches;
  }

  /** The batch form: three or four queries however many identities are asked about. */
  async findSameWorkBooksMany(queries: SameWorkQuery[], visibility: WorkVisibility): Promise<SameWorkMatch[][]> {
    if (queries.length === 0) return [];

    const sourceIds = [...new Set(queries.flatMap((query) => query.fromBookIds ?? []))];
    const sources = new Map((await this.repo.findBooks(sourceIds, visibility)).map((row) => [row.bookId, row]));

    const identities = queries.map((query) => {
      const own = (query.fromBookIds ?? []).map((id) => sources.get(id)).filter((row): row is WorkBookRow => row !== undefined);
      return { keys: own.reduce((keys, row) => mergeWorkKeys(keys, rowKeys(row)), workKeys(query.identity)), own };
    });

    const candidates = await this.repo.findCandidates(workProbe(identities.map((identity) => identity.keys)), visibility);
    const candidateKeys = new Map(candidates.map((row) => [row.bookId, rowKeys(row)]));

    const direct = identities.map(({ keys }) =>
      candidates.flatMap((row) => {
        const reason = compareWorkKeys(keys, candidateKeys.get(row.bookId)!);
        return reason ? [{ row, reason: reason as WorkMatchReason }] : [];
      }),
    );

    const groupIds = new Set<number>();
    identities.forEach(({ own }, index) => {
      for (const row of [...own, ...direct[index].map((hit) => hit.row)]) if (row.linkGroupId !== null) groupIds.add(row.linkGroupId);
    });
    const members = await this.repo.findLinkMembers([...groupIds], visibility);

    return queries.map((query, index) => {
      const excluded = new Set([...(query.excludeBookIds ?? []), ...(query.fromBookIds ?? [])]);
      const found = new Map<number, SameWorkMatch>();
      const add = (row: WorkBookRow, matchedOn: WorkMatchReason, confidence: WorkMatchConfidence, viaBookId: number | null) => {
        const media = mediaOf(row);
        if (excluded.has(row.bookId) || (query.medium && !media.includes(query.medium))) return;
        const match: SameWorkMatch = { bookId: row.bookId, libraryId: row.libraryId, confidence, matchedOn, viaBookId, media };
        const known = found.get(row.bookId);
        found.set(row.bookId, known ? stronger(known, match) : match);
      };

      const keys = identities[index].keys;
      const agreementWith = (row: WorkBookRow) => editionAgreement(keys, candidateKeys.get(row.bookId) ?? rowKeys(row));
      for (const { row, reason } of direct[index]) add(row, reason, confidenceOf(reason, agreementWith(row)), null);
      // A link is somebody's word that two records are one work, not that they are one edition in one
      // language: it is certain only from a certain seed, and only when the linked book itself agrees.
      const seeds = [
        ...identities[index].own.map((row) => ({ row, certain: true })),
        ...direct[index].map(({ row, reason }) => ({ row, certain: confidenceOf(reason, agreementWith(row)) === 'certain' })),
      ];
      for (const seed of seeds) {
        if (seed.row.linkGroupId === null) continue;
        for (const member of members) {
          if (member.linkGroupId !== seed.row.linkGroupId || member.bookId === seed.row.bookId) continue;
          add(member, 'link', seed.certain ? confidenceOf('link', agreementWith(member)) : 'probable', seed.row.bookId);
        }
      }
      return [...found.values()].sort(compareMatches);
    });
  }
}
