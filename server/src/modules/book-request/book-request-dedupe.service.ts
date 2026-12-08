import { Injectable } from '@nestjs/common';
import { bookRequestWorkKey, canonicalizeBookRequestIsbn, MetadataProviderKey, normalizeWorkToken } from '@bookorbit/types';
import type {
  BookRequestAvailability,
  BookRequestAvailabilityQuery,
  BookRequestMediaKind,
  BookRequestMetadataSource,
  BookRequestOwnedHint,
} from '@bookorbit/types';

import { WorkMatchService, type SameWorkMatch, type WorkIdentityInput, type WorkVisibility } from '../work-match/work-match.service';
import { BookRequestRepository } from './book-request.repository';

export interface WorkIdentity {
  title: string;
  /** Read as part of the title: a request for "Dune" with the subtitle "House Atreides" is not one for "Dune". */
  subtitle?: string | null;
  authors?: string[] | null;
  isbn13?: string | null;
  isbn10?: string | null;
  providerKey?: string | null;
  providerId?: string | null;
  metadataSources?: BookRequestMetadataSource[] | null;
  /**
   * The language asked for, in any spelling. Without one, a copy on the shelf is certain only by an
   * ISBN shared beside the same whole title and an author surname, or by a book link the requester named.
   */
  language?: string | null;
  mediaKind: BookRequestMediaKind;
}

export function normalizeIsbn(value: string | null | undefined): string | null {
  const normalized = (value ?? '').replace(/[^0-9Xx]/g, '').toUpperCase();
  return normalized.length === 13 || normalized.length === 10 ? normalized : null;
}

/** Re-exported so the dedupe rules read from one place; the implementation is shared with the client. */
export const normalizeToken = normalizeWorkToken;

/**
 * Every key this work could have been filed under, most specific first.
 *
 * Deriving only the preferred key is not enough. Two people can reach the same book through
 * different providers, one result carrying an ISBN13 and the other not, and their preferred keys
 * would never collide - so the second request would be created rather than folded in, and on a
 * private tracker that is two grabs of one torrent. Callers probe all of these.
 */
export function dedupeKeyCandidates(work: WorkIdentity): string[] {
  const isbnKeys: string[] = [];
  const isbn13 = normalizeIsbn(work.isbn13);
  if (isbn13 && isbn13.length === 13) isbnKeys.push(`isbn13:${isbn13}:${work.mediaKind}`);
  for (const source of work.metadataSources ?? []) {
    const canonical = canonicalizeBookRequestIsbn(source.isbn10, source.isbn13);
    if (canonical) isbnKeys.push(`isbn13:${canonical}:${work.mediaKind}`);
  }

  const providerKeys: string[] = [];
  if (work.providerKey && work.providerId) {
    providerKeys.push(`provider:${work.providerKey}:${work.providerId}:${work.mediaKind}`);
  }
  for (const source of work.metadataSources ?? []) {
    providerKeys.push(`provider:${source.providerKey}:${source.providerId}:${work.mediaKind}`);
  }

  // Any title at all produces a work key. Testing the normalized token instead used to leave every
  // non-Latin title with no key here while `primaryDedupeKey` filed the row under a constant, so
  // the probe found nothing, the insert collided with an unrelated request and the submitter got a
  // 500. The two have to agree about what a work is called, whatever alphabet it is called it in.
  const workKeys: string[] = [];
  if (work.title.trim()) {
    workKeys.push(bookRequestWorkKey(work.title, work.authors?.[0], work.mediaKind));
  }

  return [...new Set([...isbnKeys, ...providerKeys, ...workKeys])];
}

/**
 * The key a new request is stored under: the most specific one available.
 *
 * The last resort is the work key rather than a constant. A constant would be one key shared by
 * every request the candidate list came back empty for, and since the probe never looks a request
 * up under a key it was not given, the second such submission of a medium would collide on the
 * partial unique index and reach the submitter as an unexplained 500.
 */
export function primaryDedupeKey(work: WorkIdentity): string {
  const candidates = dedupeKeyCandidates(work);
  const fallback = bookRequestWorkKey(work.title, work.authors?.[0], work.mediaKind);

  const isbnKeys = candidates.filter((key) => key.startsWith('isbn13:'));
  if (isbnKeys.length <= 1) return candidates[0] ?? fallback;

  return candidates.find((key) => key.startsWith('work:')) ?? candidates[0] ?? fallback;
}

/** Stores whose ISBNs name one medium's edition: Libro.fm sells audiobooks only. */
const ISBN_MEDIUM_BY_PROVIDER: Readonly<Record<string, BookRequestMediaKind>> = { [MetadataProviderKey.LIBROFM]: 'audiobook' };

/**
 * The medium a request's ISBNs name, when every record that gave one says so and it is the medium
 * asked for. Otherwise null: a Goodreads shelf or a search result usually carries the print ISBN,
 * which names no edition of either medium, so it is only a key to the work.
 */
export function statedIsbnMedium(
  work: Pick<WorkIdentity, 'isbn13' | 'isbn10' | 'providerKey' | 'metadataSources' | 'mediaKind'>,
): BookRequestMediaKind | null {
  const carriers = [
    ...(normalizeIsbn(work.isbn13) || normalizeIsbn(work.isbn10) ? [work.providerKey ?? ''] : []),
    ...(work.metadataSources ?? [])
      .filter((source) => normalizeIsbn(source.isbn13) || normalizeIsbn(source.isbn10))
      .map((source) => source.providerKey),
  ];
  return carriers.length > 0 && carriers.every((provider) => ISBN_MEDIUM_BY_PROVIDER[provider] === work.mediaKind) ? work.mediaKind : null;
}

/** What the shared work matcher reads off a request: every ISBN and provider id it carries, its title and authors. */
export function requestWorkIdentity(work: Omit<WorkIdentity, 'mediaKind'>): WorkIdentityInput {
  const sources = work.metadataSources ?? [];
  return {
    isbns: [work.isbn13, work.isbn10, ...sources.flatMap((source) => [source.isbn13, source.isbn10])],
    providerIds: [
      ...(work.providerKey && work.providerId ? [{ provider: work.providerKey, id: work.providerId }] : []),
      ...sources.map((source) => ({ provider: source.providerKey, id: source.providerId })),
    ],
    title: work.title,
    subtitle: work.subtitle ?? null,
    authors: work.authors ?? [],
    language: work.language ?? null,
  };
}

@Injectable()
export class BookRequestDedupeService {
  constructor(
    private readonly repo: BookRequestRepository,
    private readonly works: WorkMatchService,
  ) {}

  /**
   * The strongest present copy of one work in the requested medium that the requester can see,
   * matched per work (ISBN, provider id, book link, or title plus author surname) rather than by this
   * record's own spelling of it, with how sure the match is. Only a `certain` one may settle a
   * request. `fromBookIds` is the book the request was made on, whose links count too.
   */
  async findOwnedBookFor(work: WorkIdentity, visibility: WorkVisibility, fromBookIds: number[] = []): Promise<SameWorkMatch | null> {
    const [match] = await this.works.findSameWorkBooks(
      {
        identity: requestWorkIdentity(work),
        medium: work.mediaKind,
        identityMedium: statedIsbnMedium(work),
        onlySameMediumIsbnsCount: true,
        recallTitleHead: true,
        fromBookIds,
      },
      visibility,
    );
    return match ?? null;
  }

  /** The book a "you may already have this" hint names, or null when the viewer cannot see it. */
  async ownedHint(bookId: number, visibility: WorkVisibility): Promise<BookRequestOwnedHint | null> {
    const [book] = await this.works.describeBooks([bookId], visibility);
    return book ? { bookId: book.bookId, title: book.title } : null;
  }

  /**
   * Annotates a batch of search candidates with "already in your library" and "already
   * requested". Ownership is one batched matcher pass regardless of batch size.
   */
  async checkAvailability(queries: BookRequestAvailabilityQuery[], userId: number, visibility: WorkVisibility): Promise<BookRequestAvailability[]> {
    if (queries.length === 0) return [];

    const perQueryKeys = queries.map((query) =>
      dedupeKeyCandidates({
        title: query.title,
        authors: query.author ? [query.author] : [],
        isbn13: query.isbn13,
        providerKey: query.providerKey,
        providerId: query.providerId,
        mediaKind: query.mediaKind,
      }),
    );

    const allKeys = [...new Set(perQueryKeys.flat())];

    const [owned, activeRequests] = await Promise.all([
      this.works.findSameWorkBooksMany(
        queries.map((query) => ({
          identity: requestWorkIdentity({
            title: query.title,
            authors: query.author ? [query.author] : [],
            isbn13: query.isbn13,
            providerKey: query.providerKey,
            providerId: query.providerId,
            language: query.language,
          }),
          medium: query.mediaKind,
          identityMedium: statedIsbnMedium(query),
          onlySameMediumIsbnsCount: true,
          recallTitleHead: true,
          fromBookIds: query.bookId ? [query.bookId] : [],
        })),
        visibility,
      ),
      this.repo.findActiveByDedupeKeys(allKeys),
    ]);

    const matchedRequestIds = [...new Set([...activeRequests.values()].map((row) => row.id))];
    const subscribedIds = await this.repo.findSubscribedRequestIds(userId, matchedRequestIds);
    const probableIds = owned.map(([best]) => (best?.confidence === 'probable' ? best.bookId : null)).filter((id): id is number => id !== null);
    const probableTitles =
      probableIds.length > 0
        ? new Map((await this.works.describeBooks(probableIds, visibility)).map((book) => [book.bookId, book.title]))
        : new Map();

    return queries.map((query, index) => {
      const existing = perQueryKeys[index].map((key) => activeRequests.get(key)).find((row) => row !== undefined);
      const [best] = owned[index];

      return {
        ownedBookId: best?.confidence === 'certain' ? best.bookId : null,
        possiblyOwnedBookId: best?.confidence === 'probable' ? best.bookId : null,
        possiblyOwnedTitle: best?.confidence === 'probable' ? (probableTitles.get(best.bookId) ?? null) : null,
        existingRequestId: existing?.id ?? null,
        existingRequestStatus: existing ? (existing.status as BookRequestAvailability['existingRequestStatus']) : null,
        alreadySubscribed: existing ? existing.userId === userId || subscribedIds.has(existing.id) : false,
      };
    });
  }

  /** Single-work form used on submit, where all three key shapes still have to be probed. */
  async findActiveRequestFor(work: WorkIdentity) {
    const keys = dedupeKeyCandidates(work);
    const matches = await this.repo.findActiveByDedupeKeys(keys);
    for (const key of keys) {
      const row = matches.get(key);
      if (row) return row;
    }
    return undefined;
  }
}
