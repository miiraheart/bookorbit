import { Injectable } from '@nestjs/common';
import {
  BOOK_REQUEST_MEDIA_KINDS,
  MetadataProviderKey,
  Permission,
  type SeriesCatalogEntryView,
  type SeriesRequestBlock,
  type SeriesSlotRequest,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { BookRequestService } from '../book-request/book-request.service';
import { WorkMatchService, workVisibilityFor } from '../work-match/work-match.service';
import { isNumberedBook } from './series-timeline';

export interface EntryRequests {
  requests: SeriesSlotRequest[];
  blocked: SeriesRequestBlock | null;
}

/**
 * Where the requests for a series' books stand, by the request module's own check: the one a request
 * goes through when it is sent, so no button is offered that the server would then hold back.
 */
@Injectable()
export class SeriesSlotRequestsService {
  constructor(
    private readonly requests: BookRequestService,
    private readonly works: WorkMatchService,
  ) {}

  async forEntries(entries: readonly SeriesCatalogEntryView[], user: RequestUser, libraryIds: number[]): Promise<Map<number, EntryRequests>> {
    const found = new Map(entries.map((entry): [number, EntryRequests] => [entry.id, { requests: [], blocked: blockOf(entry) }]));
    if (entries.length === 0 || !(user.isSuperuser || user.permissions.includes(Permission.BookRequestAccess))) return found;

    const asked = entries.flatMap((entry) => BOOK_REQUEST_MEDIA_KINDS.map((mediaKind) => ({ entry, mediaKind })));
    const answers = await this.requests.checkAvailability(
      asked.map(({ entry, mediaKind }) => ({
        title: entry.title,
        author: entry.authors[0] ?? null,
        isbn13: entry.isbn13,
        mediaKind,
        providerKey: MetadataProviderKey.HARDCOVER,
        providerId: entry.slug ?? entry.providerBookId,
      })),
      user,
    );
    // The check names a copy only when it is unsure of it.
    const certain = [...new Set(answers.flatMap((answer) => (answer.ownedBookId === null ? [] : [answer.ownedBookId])))];
    const owned = certain.length > 0 ? await this.works.describeBooks(certain, workVisibilityFor(user, libraryIds)) : [];
    const titles = new Map(owned.map((book) => [book.bookId, book.title?.trim()]));
    asked.forEach(({ entry, mediaKind }, index) => {
      const answer = answers[index]!;
      const state = found.get(entry.id)!;
      if (answer.existingRequestId !== null && answer.existingRequestStatus !== null) {
        const requestId = answer.alreadySubscribed ? answer.existingRequestId : null;
        state.requests.push({ mediaKind, status: answer.existingRequestStatus, requestId });
      }
      const bookId = answer.ownedBookId ?? answer.possiblyOwnedBookId ?? null;
      if (bookId !== null)
        state.blocked ??= { reason: 'held', bookId, title: titles.get(bookId) || answer.possiblyOwnedTitle?.trim() || `#${bookId}` };
    });
    return found;
  }
}

function blockOf(entry: SeriesCatalogEntryView): SeriesRequestBlock | null {
  if (!isNumberedBook(entry)) return { reason: 'record' };
  return /^\d+(?:\.0+)?$/.test(entry.position ?? '') ? null : { reason: 'position' };
}
