import { Injectable } from '@nestjs/common';
import { BOOK_REQUEST_FORMATS_BY_MEDIA_KIND, BOOK_REQUEST_MEDIA_KINDS, type BookRequestMediaKind, type ContentFilterRules } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import {
  compareWorkKeys,
  fileEditionDiffers,
  mergeWorkKeys,
  sameTitleAndSurname,
  sameTitleHeadAndAuthor,
  sameTitleWithoutAuthor,
  setVolumes,
  titleProbePattern,
  workAgreement,
  workKeys,
  workProbe,
  type WorkAgreement,
  type WorkEditionKey,
  type WorkIdentityInput,
  type WorkKeys,
} from './work-match-keys';
import { WorkMatchRepository, type WorkBookRow, type WorkVisibility } from './work-match.repository';

export type { WorkVisibility } from './work-match.repository';
export type { WorkIdentityInput } from './work-match-keys';

export type WorkMatchConfidence = 'certain' | 'probable';
/** What sets a named book apart from the identity, so it is not certain: another stated language, or another edition. */
export type WorkMatchConflict = 'language' | 'edition';
export type WorkMatchReason = 'named' | 'isbn' | 'provider' | 'link' | 'work' | 'title';

export interface SameWorkQuery {
  identity: WorkIdentityInput;
  /**
   * Books this identity is read from, such as the book a request was made on. Their own ISBNs,
   * provider ids, title and authors join the identity, books linked to them match as `certain`
   * unless the editions conflict, and they are never returned themselves. Books the viewer cannot
   * see are ignored.
   */
  fromBookIds?: number[];
  /**
   * Books a person named as this work, such as the book whose page a request was made on, once the
   * request's files are a book of their own. Each, and every book linked to it, is returned as
   * `certain` unless the editions conflict. Books the viewer cannot see are ignored.
   */
  namedBookIds?: number[];
  /**
   * The medium the identity's own ISBNs name, such as the medium a request asks for. An ISBN it
   * shares with a book holding that medium names that very edition. An ISBN one of `fromBookIds`
   * carries names that book's medium instead. Null or absent: not known.
   */
  identityMedium?: BookRequestMediaKind | null;
  /**
   * A shared ISBN not known to name an edition in the matched book's own medium (see `identityMedium`)
   * is only a key to the work: alone it finds books, but makes none certain. For a request, whose ISBN
   * is often the print edition a list or a search found, or the other format's on a book's page.
   * Beside the same whole title and an author surname, editions plainly the same and no language
   * conflict, it still makes the match certain: that is the book on the shelf, in the medium asked for.
   */
  onlySameMediumIsbnsCount?: boolean;
  /**
   * A title stated without its subtitle also finds a book stored with one ("Because We Are Bad"
   * against "Because We Are Bad: OCD and a Girl Lost in Thought"), and the other way round, when an
   * author's whole name is shared, or by title alone when the identity names no author at all. Only
   * ever probable. For a request, often typed by hand.
   */
  recallTitleHead?: boolean;
  /**
   * What the identity's own file says about its edition, from `fileEditionKey`. A book whose edition
   * it differs from (see `fileEditionDiffers`) is in conflict, named or linked alike: a book filed
   * under the title of the book it was asked from can no longer say it is abridged or one part.
   */
  fileEdition?: WorkEditionKey | null;
  /** Only books holding this medium are returned. Null or absent: any medium. */
  medium?: BookRequestMediaKind | null;
  excludeBookIds?: number[];
}

export interface SameWorkMatch {
  bookId: number;
  libraryId: number;
  /** See `confidenceOf`. `probable` is only ever a hint. */
  confidence: WorkMatchConfidence;
  matchedOn: WorkMatchReason;
  /** For `link`: the book whose link group this one was reached through. Null for `named`. */
  viaBookId: number | null;
  /** The media this book holds, judged by its content files. */
  media: BookRequestMediaKind[];
  /** For `named`: why a book a person named is only probable. Absent when nothing conflicts. */
  conflict?: WorkMatchConflict;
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

const REASON_ORDER: Record<WorkMatchReason, number> = { named: 0, isbn: 1, provider: 2, link: 3, work: 4, title: 5 };

/**
 * A matcher row reduced to the keys it is compared on. A book of several tracks may be titled after
 * its first ("Braiding Sweetgrass - Part 01"), so its volumes are read as `setVolumes` reads them.
 */
export function rowKeys(row: WorkBookRow): WorkKeys {
  const keys = workKeys({
    isbns: [row.isbn13, row.isbn10],
    providerIds: row.providerIds,
    title: row.title,
    subtitle: row.subtitle,
    authors: row.authors,
    language: row.language,
    abridged: row.abridged,
  });
  return keys.edition ? { ...keys, edition: { ...keys.edition, volumes: setVolumes(keys.edition.volumes, row.fileCount ?? 1) } } : keys;
}

/** The media a matcher row holds, judged by its content files. */
export function mediaOf(row: WorkBookRow): BookRequestMediaKind[] {
  return BOOK_REQUEST_MEDIA_KINDS.filter((kind) => BOOK_REQUEST_FORMATS_BY_MEDIA_KIND[kind].some((format) => row.formats.includes(format)));
}

/** What a match rests on besides its reason. */
export interface WorkMatchEvidence {
  /** A person said these are one work: the book asked about or one they named, or a book linked to either. */
  intended?: boolean;
  /** The shared ISBN names an edition in the medium this book holds. */
  sameMediumIsbn?: boolean;
  /** The same whole title, subtitle included, and an author surname in common. */
  sameTitle?: boolean;
}

/**
 * The one rule for how sure a match is, on the two axes of `WorkAgreement`. A conflict on either
 * (two stated languages that differ, two volumes, abridged against unabridged) is never certain.
 * Otherwise:
 * - explicit intent is certain, whatever a side leaves unsaid;
 * - a guess needs editions plainly the same, and then an edition id or a link reached through a
 *   certain match is certain when both sides state the same language;
 * - a shared ISBN is certain only beside the same whole title and an author surname in common, in
 *   any language, and then when both sides state the same language or it is shared within one
 *   medium: shelves carry wrong ISBNs, and "The Darkening" sharing one with "The Lightstruck" is no edition
 *   (a request's ISBN is weighed apart, see `onlySameMediumIsbnsCount`);
 * - everything else (a work id, the same title and a shared surname) is never certain.
 */
export function confidenceOf(reason: WorkMatchReason, agreement: WorkAgreement, evidence: WorkMatchEvidence = {}): WorkMatchConfidence {
  if (agreement.language === 'conflict' || agreement.edition === 'conflict') return 'probable';
  if (evidence.intended) return 'certain';
  if (agreement.edition !== 'same') return 'probable';
  if (reason === 'isbn') return evidence.sameTitle && (evidence.sameMediumIsbn || agreement.language === 'same') ? 'certain' : 'probable';
  return (reason === 'provider' || reason === 'link') && agreement.language === 'same' ? 'certain' : 'probable';
}

/**
 * The medium each of an identity's ISBNs names: the one it asks for, or, for an ISBN a book it is
 * read from carries, that book's own when it holds one medium only.
 */
function isbnMedia(query: SameWorkQuery, own: WorkBookRow[]): Map<string, BookRequestMediaKind> {
  const media = new Map<string, BookRequestMediaKind>();
  if (query.identityMedium) for (const isbn of workKeys(query.identity).isbn13s) media.set(isbn, query.identityMedium);
  for (const row of own) {
    const held = mediaOf(row);
    for (const isbn of rowKeys(row).isbn13s) {
      if (held.length === 1) media.set(isbn, held[0]);
      else media.delete(isbn);
    }
  }
  return media;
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
 * an existing book link, by a book a person named, or by title plus a shared author surname. How
 * sure each is follows `confidenceOf`; a probable match must never settle anything alone. One matcher for every caller, so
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

    const sourceIds = [...new Set(queries.flatMap((query) => [...(query.fromBookIds ?? []), ...(query.namedBookIds ?? [])]))];
    const sources = new Map((await this.repo.findBooks(sourceIds, visibility)).map((row) => [row.bookId, row]));
    const read = (ids: number[] | undefined) => (ids ?? []).map((id) => sources.get(id)).filter((row): row is WorkBookRow => row !== undefined);

    const identities = queries.map((query) => {
      const own = read(query.fromBookIds);
      return {
        keys: own.reduce((keys, row) => mergeWorkKeys(keys, rowKeys(row)), workKeys(query.identity)),
        authors: [...(query.identity.authors ?? []), ...own.flatMap((row) => row.authors)],
        own,
        named: read(query.namedBookIds),
      };
    });

    const titles = queries.flatMap((query, index) =>
      query.recallTitleHead === true && identities[index].keys.surnames.size === 0 ? (titleProbePattern(query.identity.title) ?? []) : [],
    );
    const probe = workProbe(identities.map((identity) => identity.keys));
    const candidates = await this.repo.findCandidates(titles.length > 0 ? { ...probe, titles } : probe, visibility);
    const candidateKeys = new Map(candidates.map((row) => [row.bookId, rowKeys(row)]));

    const direct = identities.map(({ keys, authors }, index) =>
      candidates.flatMap((row) => {
        const candidate = candidateKeys.get(row.bookId)!;
        const recalled =
          queries[index].recallTitleHead === true &&
          (sameTitleHeadAndAuthor(keys, authors, candidate, row.authors) || sameTitleWithoutAuthor(keys, candidate));
        const reason = compareWorkKeys(keys, candidate) ?? (recalled ? 'title' : null);
        return reason ? [{ row, reason: reason as WorkMatchReason }] : [];
      }),
    );

    const groupIds = new Set<number>();
    identities.forEach(({ own, named }, index) => {
      for (const row of [...own, ...named, ...direct[index].map((hit) => hit.row)]) if (row.linkGroupId !== null) groupIds.add(row.linkGroupId);
    });
    const members = await this.repo.findLinkMembers([...groupIds], visibility);

    return queries.map((query, index) => {
      const excluded = new Set([...(query.excludeBookIds ?? []), ...(query.fromBookIds ?? [])]);
      const found = new Map<number, SameWorkMatch>();
      const add = (
        row: WorkBookRow,
        matchedOn: WorkMatchReason,
        confidence: WorkMatchConfidence,
        viaBookId: number | null,
        conflict: WorkMatchConflict | null = null,
      ) => {
        const media = mediaOf(row);
        if (excluded.has(row.bookId) || (query.medium && !media.includes(query.medium))) return;
        const match: SameWorkMatch = {
          bookId: row.bookId,
          libraryId: row.libraryId,
          confidence,
          matchedOn,
          viaBookId,
          media,
          ...(conflict ? { conflict } : {}),
        };
        const known = found.get(row.bookId);
        found.set(row.bookId, known ? stronger(known, match) : match);
      };

      const { keys, own, named } = identities[index];
      const agreementWith = (row: WorkBookRow): WorkAgreement => {
        const candidate = candidateKeys.get(row.bookId) ?? rowKeys(row);
        const agreement = workAgreement(keys, candidate);
        return query.fileEdition && fileEditionDiffers(query.fileEdition, candidate.edition) ? { ...agreement, edition: 'conflict' } : agreement;
      };
      const media = isbnMedia(query, own);
      const sameMediumIsbn = (row: WorkBookRow) => {
        const held = mediaOf(row);
        return [...(candidateKeys.get(row.bookId) ?? rowKeys(row)).isbn13s].some((isbn) => held.includes(media.get(isbn)!));
      };
      const directConfidence = (row: WorkBookRow, reason: WorkMatchReason): WorkMatchConfidence => {
        const candidate = candidateKeys.get(row.bookId) ?? rowKeys(row);
        if (reason === 'isbn' && query.onlySameMediumIsbnsCount === true && !sameMediumIsbn(row)) {
          const agreement = agreementWith(row);
          if (sameTitleAndSurname(keys, candidate) && agreement.edition === 'same' && agreement.language !== 'conflict') return 'certain';
          // Weighed as if it carried no ISBN, so an edition id it also shares still counts.
          const other = compareWorkKeys({ ...keys, isbn13s: new Set() }, candidate);
          return other ? confidenceOf(other, agreementWith(row)) : 'probable';
        }
        return confidenceOf(reason, agreementWith(row), {
          sameMediumIsbn: reason === 'isbn' && sameMediumIsbn(row),
          sameTitle: sameTitleAndSurname(keys, candidate),
        });
      };

      for (const { row, reason } of direct[index]) add(row, reason, directConfidence(row, reason), null);
      for (const row of named) {
        const agreement = agreementWith(row);
        const conflict = agreement.language === 'conflict' ? 'language' : agreement.edition === 'conflict' ? 'edition' : null;
        add(row, 'named', confidenceOf('named', agreement, { intended: true }), null, conflict);
      }
      // A link is somebody's word that two records are one work, not that they are one edition in one
      // language. Reached from the book asked about or one a person named, it is that person's intent
      // and holds unless the editions conflict; reached through a match, it holds only as far as that
      // match does, and only when the linked book states the same language.
      const seeds = [
        ...[...own, ...named].map((row) => ({ row, intended: true, certain: true })),
        ...direct[index].map(({ row, reason }) => ({ row, intended: false, certain: directConfidence(row, reason) === 'certain' })),
      ];
      for (const seed of seeds) {
        if (seed.row.linkGroupId === null) continue;
        for (const member of members) {
          if (member.linkGroupId !== seed.row.linkGroupId || member.bookId === seed.row.bookId) continue;
          add(member, 'link', seed.certain ? confidenceOf('link', agreementWith(member), { intended: seed.intended }) : 'probable', seed.row.bookId);
        }
      }
      return [...found.values()].sort(compareMatches);
    });
  }
}
