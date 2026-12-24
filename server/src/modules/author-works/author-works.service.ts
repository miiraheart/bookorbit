import { Injectable, Logger } from '@nestjs/common';
import {
  AUTHOR_WORKS_PROVIDER_KEY,
  BOOK_REQUEST_MEDIA_KINDS,
  normalizeWorkToken,
  type AuthorWorksReason,
  type AuthorWorksResult,
  type BookRequestAvailabilityQuery,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { AuthorsService } from '../authors/authors.service';
import { BookRequestService } from '../book-request/book-request.service';
import { LibraryService } from '../library/library.service';
import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { ProviderConfigService } from '../metadata-preferences/provider-config.service';
import { personTokenKey } from '../read-aloud-pairs/read-aloud-match-keys';
import { filterAuthorWorks, ownedLanguages, preferredLanguage } from './author-works-filter';
import {
  authorNameVariants,
  matchOwnedWorks,
  ownedEditionIndex,
  sameAuthor,
  workIdentities,
  type LocalAuthorBook,
  type OwnedEditionIndex,
  type WorkIdentity,
} from './author-works-match';
import { pickCandidate, pickContributor, candidateBooks } from './author-works-resolve';
import { foldAvailability, mergeRequests, toAuthorWork, type WorkAvailability, type WorkAvailabilityQuery } from './author-works-rows';
import { AuthorWorksRepository, type AuthorName } from './author-works.repository';
import { HardcoverAuthorClient, type HardcoverAuthorCandidate, type HardcoverOwnedBook } from './hardcover-author.client';

const RESOLVED_TTL_MS = 24 * 60 * 60 * 1000;
const UNRESOLVED_TTL_MS = 60 * 60 * 1000;
const MAX_CACHED_AUTHORS = 300;
const MAX_LOOKUP_BOOKS = 100;

interface ResolvedAuthor {
  candidate: HardcoverAuthorCandidate | null;
  editions: OwnedEditionIndex;
}

interface CachedAuthor extends ResolvedAuthor {
  expiresAt: number;
}

class HardcoverUnavailableError extends Error {}

@Injectable()
export class AuthorWorksService {
  private readonly logger = new Logger(AuthorWorksService.name);
  private readonly cache = new Map<string, CachedAuthor>();

  constructor(
    private readonly repo: AuthorWorksRepository,
    private readonly hardcover: HardcoverAuthorClient,
    private readonly providerConfig: ProviderConfigService,
    private readonly authors: AuthorsService,
    private readonly libraries: LibraryService,
    private readonly requests: BookRequestService,
  ) {}

  /** `signal` ends with the request, so a page closed early stops its Hardcover calls. */
  async forAuthor(user: RequestUser, authorId: number, signal?: AbortSignal): Promise<AuthorWorksResult> {
    const author = await this.authors.findOne(user, authorId);
    return this.build(user, { id: author.id, name: author.name }, await this.libraries.findAccessibleLibraryIds(user), signal);
  }

  /** The works of the book's first author. A book this user cannot see answers like one without an author. */
  async forBook(user: RequestUser, bookId: number, signal?: AbortSignal): Promise<AuthorWorksResult> {
    const libraryIds = await this.libraries.findAccessibleLibraryIds(user);
    const author = await this.repo.firstAuthorOfBook(bookId, libraryIds);
    if (!author) return { authorId: null, authorName: null, hardcoverAuthorId: null, reason: 'author_unresolved', works: [] };
    return this.build(user, author, libraryIds, signal);
  }

  private async build(user: RequestUser, author: AuthorName, libraryIds: number[], signal?: AbortSignal): Promise<AuthorWorksResult> {
    const empty = (reason: AuthorWorksReason): AuthorWorksResult => ({
      authorId: author.id,
      authorName: author.name,
      hardcoverAuthorId: null,
      reason,
      works: [],
    });
    const { enabled, apiKey } = (await this.providerConfig.getConfig()).hardcover;
    if (!enabled || !apiKey) return empty('provider_disabled');

    const sameName = (await this.repo.authorNames()).filter((row) => sameAuthor(row.name, author.name));
    const spellings = sameName.length > 0 ? sameName : [author];
    const names = spellings.map((row) => row.name);
    const books = await this.repo.booksByAuthors(
      spellings.map((row) => row.id),
      libraryIds,
    );

    const ownedIn = books.map((book) => book.language);
    const allowed = ownedLanguages(ownedIn);
    let resolved: ResolvedAuthor;
    try {
      resolved = await this.resolve(author.name, names, books, [...allowed].sort(), apiKey, signal);
    } catch (err) {
      if (err instanceof ProviderThrottleError) return empty('provider_throttled');
      if (err instanceof HardcoverUnavailableError) return empty('provider_unavailable');
      throw err;
    }
    const { candidate, editions } = resolved;
    if (!candidate) return empty('author_unresolved');

    const { kept, foreign } = filterAuthorWorks([...candidate.works, ...candidate.more], allowed);
    const identities = workIdentities(kept, candidate.aliases);
    const { owned } = matchOwnedWorks(identities, books, editions);
    const [availability, ownRequests] = await Promise.all([
      this.availability(user, identities, kept, names),
      this.repo.findRequests(
        user.id,
        kept.map((book) => book.slug),
      ),
    ]);
    const language = preferredLanguage(ownedIn);
    const topReaders = kept.reduce((top, book) => Math.max(top, book.users_count ?? 0), 0);

    return {
      authorId: author.id,
      authorName: author.name,
      hardcoverAuthorId: candidate.id,
      reason: null,
      works: kept.map((book) => {
        const found = availability.get(book.id);
        return toAuthorWork(book, {
          fallbackAuthor: candidate.name,
          topReaders,
          language,
          foreign: foreign.has(book.id),
          ownedBookIds: [...(owned.get(book.id) ?? []), ...(found?.ownedBookIds ?? [])],
          requests: mergeRequests(ownRequests.get(book.slug), found?.active),
        });
      }),
    };
  }

  /** The request module's own ownership and duplicate-request check, asked once per spelling of the author. */
  private async availability(
    user: RequestUser,
    identities: readonly WorkIdentity[],
    kept: readonly { id: number; title: string }[],
    names: readonly string[],
  ): Promise<Map<number, WorkAvailability>> {
    const spellings = [...new Map(authorNameVariants(names).map((name) => [normalizeWorkToken(name), name])).values()];
    const titles = new Map(kept.map((book) => [book.id, book.title]));
    const index: WorkAvailabilityQuery[] = [];
    const queries: BookRequestAvailabilityQuery[] = [];
    for (const work of identities) {
      for (const mediaKind of BOOK_REQUEST_MEDIA_KINDS) {
        for (const author of spellings) {
          index.push({ workId: work.id, mediaKind });
          queries.push({
            title: titles.get(work.id) ?? '',
            author,
            isbn13: work.isbn13s[0] ?? null,
            mediaKind,
            providerKey: AUTHOR_WORKS_PROVIDER_KEY,
            providerId: work.slug,
          });
        }
      }
    }
    return foldAvailability(index, await this.requests.checkAvailability(queries, user));
  }

  /** The Hardcover author behind a local one, cached with their works per set of owned languages. A failed call is never cached. */
  private async resolve(
    name: string,
    names: string[],
    books: LocalAuthorBook[],
    languages: string[],
    apiKey: string,
    signal?: AbortSignal,
  ): Promise<ResolvedAuthor> {
    const key = `${personTokenKey(name) || `raw:${name.trim().toLowerCase()}`}|${languages.join(',')}`;
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached;

    const startedAt = Date.now();
    const ownedBooks = await this.ownedBooks(books, apiKey, signal);
    const candidate =
      (await this.fromOwnedBooks(names, ownedBooks, languages, apiKey, signal)) ?? (await this.fromName(names, books, languages, apiKey, signal));
    const resolved: ResolvedAuthor = { candidate, editions: ownedEditionIndex(ownedBooks) };
    this.cache.delete(key);
    if (this.cache.size >= MAX_CACHED_AUTHORS) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { ...resolved, expiresAt: Date.now() + (candidate ? RESOLVED_TTL_MS : UNRESOLVED_TTL_MS) });
    this.logger.log(
      `[author_works.resolve] [end] durationMs=${Date.now() - startedAt} hardcoverAuthorId=${candidate?.id ?? 'none'} works=${candidate ? candidateBooks(candidate).length : 0}`,
    );
    return resolved;
  }

  /** Which Hardcover books the owned ISBNs and slugs belong to. An unusable answer only costs the ISBN matches. */
  private async ownedBooks(books: LocalAuthorBook[], apiKey: string, signal?: AbortSignal): Promise<HardcoverOwnedBook[]> {
    const isbns = [...new Set(books.flatMap((book) => (book.isbn13?.length === 13 ? [book.isbn13] : [])))].slice(0, MAX_LOOKUP_BOOKS);
    const slugs = [...new Set(books.flatMap((book) => (book.hardcoverSlug ? [book.hardcoverSlug] : [])))].slice(0, MAX_LOOKUP_BOOKS);
    if (isbns.length === 0 && slugs.length === 0) return [];
    return (await this.hardcover.ownedBooks(isbns, slugs, apiKey, signal)) ?? [];
  }

  private async fromOwnedBooks(
    names: string[],
    ownedBooks: HardcoverOwnedBook[],
    languages: string[],
    apiKey: string,
    signal?: AbortSignal,
  ): Promise<HardcoverAuthorCandidate | null> {
    const id = pickContributor(
      ownedBooks.flatMap((book) => book.contributions),
      names,
    );
    if (id === null) return null;
    const found = await this.hardcover.authors({ id: { _eq: id } }, languages, apiKey, signal);
    if (!found) throw new HardcoverUnavailableError();
    return found[0] ?? null;
  }

  private async fromName(
    names: string[],
    books: LocalAuthorBook[],
    languages: string[],
    apiKey: string,
    signal?: AbortSignal,
  ): Promise<HardcoverAuthorCandidate | null> {
    const found = await this.hardcover.authors({ name: { _in: authorNameVariants(names) } }, languages, apiKey, signal);
    if (!found) throw new HardcoverUnavailableError();
    return pickCandidate(found, books);
  }
}
