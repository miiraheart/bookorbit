import { Injectable, Logger } from '@nestjs/common';
import { isBookRequestMediaKind, type BookRequestHandbackCode, type BookRequestMediaKind } from '@bookorbit/types';

import { sanitizeLogValue } from '../../../common/utils/log-sanitize.utils';
import type { BookRequestRow } from '../../../db/schema';
import { AuthService } from '../../auth/auth.service';
import { BookLinkService, type SameWorkLinkOutcome } from '../../book-link/book-link.service';
import { LibraryService } from '../../library/library.service';
import { suggestReadAlongCandidate } from '../../read-aloud-pairs/read-aloud-pairs-store';
import { ReadAloudPairsRepository } from '../../read-aloud-pairs/read-aloud-pairs.repository';
import { fileEditionKey, sameFullTitle, sharesAuthorName, workTitleKey } from '../../work-match/work-match-keys';
import { WorkMatchService, workVisibilityFor, type SameWorkQuery, type WorkBook, type WorkMatchConflict } from '../../work-match/work-match.service';
import { requestWorkIdentity } from '../book-request-dedupe.service';
import { BookRequestRepository } from '../book-request.repository';

const OTHER_MEDIUM: Record<BookRequestMediaKind, BookRequestMediaKind> = { ebook: 'audiobook', audiobook: 'ebook' };

/** What the imported file said about itself before it was filed under the request's title. */
export interface ImportedFileNames {
  embedded?: { title?: string | null; subtitle?: string | null; abridged?: boolean | null } | null;
  releaseTitle?: string | null;
  /** The import's content files in its own format; above one, the tag title is the first track's. */
  fileCount?: number;
}

export type ImportPairingOutcome =
  { kind: SameWorkLinkOutcome; bookId: number } | { kind: 'suggested'; bookIds: number[] } | { kind: 'none' | 'skipped' | 'failed' };

/** Why the book a request named as the same work was not linked, which the request records and shows. */
type NotLinkedReason = WorkMatchConflict | 'title' | 'author' | 'group_full' | 'unavailable' | 'failed';

const NOT_LINKED_CODES: Record<NotLinkedReason, BookRequestHandbackCode> = {
  language: 'NOT_LINKED_LANGUAGE',
  edition: 'NOT_LINKED_EDITION',
  title: 'NOT_LINKED_TITLE',
  author: 'NOT_LINKED_AUTHOR',
  group_full: 'NOT_LINKED_GROUP_FULL',
  unavailable: 'NOT_LINKED_UNAVAILABLE',
  failed: 'NOT_LINKED_FAILED',
};

const NOT_LINKED_PROSE: Record<NotLinkedReason, string> = {
  language: 'it is in another language',
  edition: 'it is another edition',
  title: 'it has another title',
  author: 'its author is not one the request names',
  group_full: 'its link group is full',
  unavailable: 'that book is gone or hidden from the requester',
  failed: 'linking failed',
};

/**
 * Ties a request's files, once filed as a book of their own, to the same work already on the shelf
 * in the other medium, so an audiobook request meets the ebook in another library and the reverse.
 *
 * Only books the requester can see are considered: the libraries they reach, under their content
 * filters. A certain match is linked; anything weaker is only put forward on the read-along page.
 * The request's source book was named by the requester (the book whose page it was made from, the
 * other half of its pair once that landed, or the copy it was asked for beside anyway), so it is
 * linked, in either medium, unless its title is another one (or, for a copy in the requested medium,
 * its author) or the two editions conflict (another stated language, another volume, abridged against
 * unabridged), or the file's own tags or release name say abridged, one part or another volume where
 * that book does not. When that book is not
 * linked the request records why, so the import is never a silent orphan. Never fails the import.
 */
@Injectable()
export class RequestImportPairingService {
  private readonly logger = new Logger(RequestImportPairingService.name);

  constructor(
    private readonly auth: AuthService,
    private readonly libraries: LibraryService,
    private readonly works: WorkMatchService,
    private readonly links: BookLinkService,
    private readonly readAlongPairs: ReadAloudPairsRepository,
    private readonly requests: BookRequestRepository,
  ) {}

  async pairImported(request: BookRequestRow, bookId: number, file: ImportedFileNames = {}): Promise<ImportPairingOutcome> {
    const event = 'book_request.import_pairing';
    const startedAt = Date.now();
    try {
      const outcome = await this.pair(request, bookId, file);
      const detail =
        'bookIds' in outcome ? ` matchBookIds=${outcome.bookIds.join(',')}` : 'bookId' in outcome ? ` matchBookId=${outcome.bookId}` : '';
      this.logger.log(
        `[${event}] [end] requestId=${request.id} bookId=${bookId} outcome=${outcome.kind}${detail} durationMs=${Date.now() - startedAt} - looked for the same work in the other medium`,
      );
      return outcome;
    } catch (error) {
      this.logger.warn(
        `[${event}] [fail] requestId=${request.id} bookId=${bookId} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - the import stands, unpaired`,
      );
      if (request.sourceBookId !== null) await this.recordNotLinked(request, 'failed', null);
      return { kind: 'failed' };
    }
  }

  private async pair(request: BookRequestRow, bookId: number, file: ImportedFileNames): Promise<ImportPairingOutcome> {
    if (!isBookRequestMediaKind(request.mediaKind)) return { kind: 'skipped' };
    // Filed into the very book it named, so there is nothing left to tie together.
    if (bookId === request.sourceBookId) return { kind: 'none' };
    const requester = await this.auth.findActingUser(request.userId);
    if (!requester) return { kind: 'skipped' };

    const visibility = workVisibilityFor(requester, await this.libraries.findAccessibleLibraryIds(requester));
    const [source] = request.sourceBookId === null ? [] : await this.works.describeBooks([request.sourceBookId], visibility);
    // A source in the requested medium is the copy this one was asked for beside anyway: another
    // edition of it, but only under the same whole title by an author of the same whole name, since
    // the hold may have rested on a shared ISBN ("The Lightstruck" held against "The Darkening") or a
    // title head alone ("Dune" held against "Dune: House Atreides"). The other medium's book was named outright.
    const sameMediumSource = source?.media.includes(request.mediaKind) ?? false;
    const sourceDiffers: NotLinkedReason | null =
      !source || !sameMediumSource
        ? null
        : !sameFullTitle(workTitleKey(request.title, request.subtitle), workTitleKey(source.title, source.subtitle))
          ? 'title'
          : sharesAuthorName(request.authors, source.authors)
            ? null
            : 'author';
    const sourceAgrees = source !== undefined && sourceDiffers === null;
    const named = sourceAgrees ? [source.bookId] : [];
    // The other half of a pair, once landed, is the same work by the requester's word too. It is the
    // source the half that landed first names, unless this half already names a copy it was asked beside.
    const companionBookId = await this.landedCompanionBookId(request);
    const otherNamed = companionBookId === null || named.includes(companionBookId) ? named : [...named, companionBookId];
    const query = (medium: BookRequestMediaKind, namedBookIds: number[]): SameWorkQuery => ({
      // The language the request asked for says nothing about what was downloaded: only the imported
      // book's own counts, so an English file grabbed for a French request is never linked as certain.
      identity: { ...requestWorkIdentity(request), language: null },
      fromBookIds: [bookId],
      namedBookIds,
      fileEdition: fileEditionKey(file.embedded ?? null, file.releaseTitle ?? null, file.fileCount),
      medium,
    });
    const [matches, sameMedium = []] = await this.works.findSameWorkBooksMany(
      [query(OTHER_MEDIUM[request.mediaKind], otherNamed), ...(sameMediumSource && sourceAgrees ? [query(request.mediaKind, named)] : [])],
      visibility,
    );

    // The matcher's order: certain first, then the named book, ISBN, provider id, link, then the lowest id.
    const certain = matches.find((match) => match.confidence === 'certain') ?? sameMedium.find((match) => match.confidence === 'certain');
    if (certain) {
      const kind = await this.links.linkSameWork(certain.bookId, bookId, request.userId);
      if (kind === 'group_full' && source) await this.recordNotLinked(request, 'group_full', source);
      // Linked to the other format, and asked for beside a copy in its own: that copy joins the same group.
      const copy = matches.includes(certain) ? sameMedium.find((match) => match.confidence === 'certain') : undefined;
      if (copy && (kind === 'linked' || kind === 'already_linked')) await this.links.linkSameWork(bookId, copy.bookId, request.userId);
      return { kind, bookId: certain.bookId };
    }

    if (request.sourceBookId !== null) {
      const conflict = [...matches, ...sameMedium].find((match) => match.bookId === request.sourceBookId)?.conflict;
      await this.recordNotLinked(request, sourceDiffers ?? conflict ?? 'unavailable', source ?? null);
    }

    const probable = matches.map((match) => match.bookId);
    if (probable.length === 0) return { kind: 'none' };
    const audiobook = request.mediaKind === 'audiobook';
    const audiobookIds = audiobook ? [bookId] : probable;
    await this.readAlongPairs.update(
      (store) => {
        for (const other of probable) suggestReadAlongCandidate(store, audiobook ? bookId : other, audiobook ? other : bookId);
      },
      null,
      audiobookIds,
    );
    return { kind: 'suggested', bookIds: probable };
  }

  /** The book the other half of this request's pair landed as, when it has. */
  private async landedCompanionBookId(request: BookRequestRow): Promise<number | null> {
    if (!request.companionRequestId) return null;
    const companion = (await this.requests.findById(request.companionRequestId))?.request;
    return companion?.companionRequestId === request.id && companion.status === 'available' ? companion.matchedBookId : null;
  }

  /**
   * Says on the filed request why the book it named was not linked. Only on an available request,
   * so a later retry or a person's decision is never overwritten, and never fails the import.
   */
  private async recordNotLinked(request: BookRequestRow, reason: NotLinkedReason, source: WorkBook | null): Promise<void> {
    const title = source?.title?.trim() || null;
    try {
      await this.requests.updateIf(request.id, ['available'], {
        statusReason: `Not linked to ${title ? `"${title}"` : 'the book it named'}: ${NOT_LINKED_PROSE[reason]}`,
        failureCode: NOT_LINKED_CODES[reason],
        // A book the requester cannot see is never named, not even by its id.
        failureMeta: source ? { bookId: source.bookId, ...(title ? { title } : {}) } : null,
      });
      this.logger.log(
        `[book_request.import_pairing] [end] requestId=${request.id} sourceBookId=${request.sourceBookId} reason=${reason} - the book the request named was not linked, recorded on the request`,
      );
    } catch (error) {
      this.logger.warn(
        `[book_request.import_pairing] [fail] requestId=${request.id} sourceBookId=${request.sourceBookId} reason=${reason} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - could not record why the book was not linked`,
      );
    }
  }
}
