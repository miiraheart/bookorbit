import { Injectable, Logger } from '@nestjs/common';

import { HardcoverPace } from '../../common/provider-pace/hardcover-pace';
import { toBearerAuthorization } from '../../common/utils/bearer-token.utils';
import { fetchWithThrottle } from '../metadata-fetch/fetch-with-throttle';
import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { PROVIDER_TIMEOUT_MS } from '../metadata-fetch/providers/provider-constants';
import { buildRequestSignal, sanitizeLogError } from '../metadata-fetch/providers/provider-utils';

const GRAPHQL_ENDPOINT = 'https://api.hardcover.app/v1/graphql';

export interface HardcoverContributor {
  contribution: string | null;
  author: { id: number; name: string } | null;
}

export interface HardcoverAuthorBook {
  id: number;
  title: string;
  subtitle: string | null;
  slug: string;
  users_count: number | null;
  ratings_count: number | null;
  rating: number | null;
  release_year: number | null;
  image: { url: string | null } | null;
  contributions: HardcoverContributor[];
  featured_book_series: { position: number | null; series: { name: string } | null } | null;
  default_ebook_edition: { isbn_13: string | null } | null;
  default_physical_edition: { isbn_13: string | null } | null;
  languages: { language: { code2: string | null } | null }[];
  /** The most used editions in the languages asked for: their titles are the work's titles in those languages. */
  local: { title: string | null; language: { code2: string | null } | null }[];
}

/** A Hardcover book found from an ISBN or slug this user owns; `workId` is the work it is an edition or a translation of. */
export interface HardcoverOwnedBook {
  isbn13: string | null;
  slug: string | null;
  workId: number;
  contributions: HardcoverContributor[];
}

export interface HardcoverAuthorContribution {
  contribution: string | null;
  book: HardcoverAuthorBook | null;
}

export interface HardcoverAuthorAlias {
  book: { title: string; canonical_id: number | null } | null;
}

export interface HardcoverAuthorCandidate {
  id: number;
  name: string;
  users_count: number | null;
  works: HardcoverAuthorContribution[];
  more: HardcoverAuthorContribution[];
  aliases: HardcoverAuthorAlias[];
}

const BOOK_FIELDS = `
  id title subtitle slug users_count ratings_count rating release_year
  image { url }
  contributions(limit: 8) { contribution author { id name } }
  featured_book_series { position series { name } }
  default_ebook_edition { isbn_13 }
  default_physical_edition { isbn_13 }
  languages: editions(distinct_on: [language_id], limit: 40) { language { code2 } }
  local: editions(where: { language: { code2: { _in: $langs } } }, order_by: { users_count: desc }, limit: 8) { title language { code2 } }
`;

// Hardcover answers at most 100 contributions per field and in no order, so the works are asked
// for most read first, in two pages. A record with a canonical_id is a translation or a duplicate
// of another work: only its title is kept, to recognise an owned copy under that title.
const WORKS = `where: { contributable_type: { _eq: "Book" }, book: { canonical_id: { _is_null: true }, compilation: { _eq: false } } }, order_by: { book: { users_count: desc } }`;

const AUTHORS_QUERY = `
  query AuthorWorks($where: authors_bool_exp!, $langs: [String!]!) {
    authors(where: $where, order_by: { users_count: desc }, limit: 5) {
      id name users_count
      works: contributions(${WORKS}, limit: 100) { contribution book { ${BOOK_FIELDS} } }
      more: contributions(${WORKS}, limit: 100, offset: 100) { contribution book { ${BOOK_FIELDS} } }
      aliases: contributions(
        where: { contributable_type: { _eq: "Book" }, book: { canonical_id: { _is_null: false } } }
        order_by: { book: { users_count: desc } }
        limit: 100
      ) { book { title canonical_id } }
    }
  }
`;

const OWNED_BOOKS_QUERY = `
  query OwnedBooks($isbns: [String!]!, $slugs: [String!]!) {
    editions(where: { isbn_13: { _in: $isbns } }, limit: 300) {
      isbn_13
      book { id canonical_id contributions(limit: 8) { contribution author { id name } } }
    }
    books(where: { slug: { _in: $slugs } }, limit: 100) {
      id canonical_id slug
      contributions(limit: 8) { contribution author { id name } }
    }
  }
`;

interface OwnedBookRecord {
  id: number;
  canonical_id: number | null;
  slug?: string;
  contributions: HardcoverContributor[] | null;
}

function ownedBook(record: OwnedBookRecord, isbn13: string | null): HardcoverOwnedBook {
  return { isbn13, slug: record.slug ?? null, workId: record.canonical_id ?? record.id, contributions: record.contributions ?? [] };
}

@Injectable()
export class HardcoverAuthorClient {
  private readonly logger = new Logger(HardcoverAuthorClient.name);

  constructor(private readonly pace: HardcoverPace) {}

  /**
   * Author records matching a Hardcover filter, each with its works and their titles in `languages`. Null when the answer is unusable.
   * Throws when `signal` aborts, so a page closed early never leaves an empty answer behind.
   */
  async authors(
    where: Record<string, unknown>,
    languages: string[],
    apiKey: string,
    signal?: AbortSignal,
  ): Promise<HardcoverAuthorCandidate[] | null> {
    const data = await this.post<{ authors?: HardcoverAuthorCandidate[] }>(
      'author-works',
      AUTHORS_QUERY,
      { where, langs: languages },
      apiKey,
      signal,
    );
    return Array.isArray(data?.authors) ? data.authors : null;
  }

  /** The Hardcover books behind owned ISBNs and slugs. Null when the answer is unusable. */
  async ownedBooks(isbns: string[], slugs: string[], apiKey: string, signal?: AbortSignal): Promise<HardcoverOwnedBook[] | null> {
    const data = await this.post<{ editions?: { isbn_13: string | null; book: OwnedBookRecord | null }[]; books?: OwnedBookRecord[] }>(
      'owned-books',
      OWNED_BOOKS_QUERY,
      { isbns, slugs },
      apiKey,
      signal,
    );
    if (!Array.isArray(data?.editions) || !Array.isArray(data?.books)) return null;
    return [
      ...data.editions.flatMap((edition) => (edition.book ? [ownedBook(edition.book, edition.isbn_13)] : [])),
      ...data.books.map((book) => ownedBook(book, null)),
    ];
  }

  private async post<T>(op: string, query: string, variables: Record<string, unknown>, apiKey: string, signal?: AbortSignal): Promise<T | null> {
    const startedAt = Date.now();
    try {
      const res = await this.pace.run(
        () =>
          fetchWithThrottle(GRAPHQL_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: toBearerAuthorization(apiKey) },
            body: JSON.stringify({ query, variables }),
            signal: buildRequestSignal(PROVIDER_TIMEOUT_MS.DEFAULT, signal),
          }),
        signal,
      );
      this.pace.observe(res.headers);
      if (!res.ok) {
        this.logger.warn(`[hardcover] [fail] op=${op} status=${res.status} durationMs=${Date.now() - startedAt} message="non-ok response"`);
        return null;
      }
      const body = (await res.json()) as { data?: T | null; errors?: unknown };
      if (body.errors !== undefined || !body.data) {
        this.logger.warn(`[hardcover] [fail] op=${op} durationMs=${Date.now() - startedAt} message="graphql error body"`);
        return null;
      }
      this.logger.log(`[hardcover] [end] op=${op} status=${res.status} durationMs=${Date.now() - startedAt}`);
      return body.data;
    } catch (err) {
      if (err instanceof ProviderThrottleError || signal?.aborted) throw err;
      this.logger.warn(`[hardcover] [fail] op=${op} durationMs=${Date.now() - startedAt} message="${sanitizeLogError(err)}"`);
      return null;
    }
  }
}
