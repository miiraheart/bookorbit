import { Injectable, Logger } from '@nestjs/common';

import { toBearerAuthorization } from '../../common/utils/bearer-token.utils';
import { fetchWithThrottle } from '../metadata-fetch/fetch-with-throttle';
import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { PROVIDER_DELAYS_MS, PROVIDER_TIMEOUT_MS } from '../metadata-fetch/providers/provider-constants';
import { buildRequestSignal, sanitizeLogError, sleep } from '../metadata-fetch/providers/provider-utils';

const GRAPHQL_ENDPOINT = 'https://api.hardcover.app/v1/graphql';

export interface HardcoverContributorRow {
  contribution: string | null;
  author: { name: string | null } | null;
}

export interface HardcoverSeriesBook {
  id: number;
  title: string | null;
  slug: string | null;
  release_date: string | null;
  image: { url: string | null } | null;
  contributions: HardcoverContributorRow[] | null;
  audio: { asin: string | null; release_date: string | null; contributions: HardcoverContributorRow[] | null }[] | null;
  ebook: { isbn_13: string | null; release_date: string | null }[] | null;
}

export interface HardcoverBookSeriesRow {
  position: number | null;
  details: string | null;
  book: HardcoverSeriesBook | null;
}

export interface HardcoverSeriesRecord {
  id: number;
  name: string;
  slug: string | null;
  is_completed: boolean | null;
  books_count: number | null;
  primary_books_count: number | null;
  main: HardcoverBookSeriesRow[];
  omnibus: HardcoverBookSeriesRow[];
}

/** A series a library book belongs to on Hardcover, found from its ISBN or slug. */
export interface HardcoverSeriesMembership {
  isbn13: string | null;
  slug: string | null;
  seriesId: number;
  seriesName: string;
  position: number | null;
}

export interface HardcoverSeriesHit {
  id: number;
  name: string;
  authorName: string | null;
  booksCount: number | null;
}

/** An author's book on Hardcover, with the series it sits in, if any. */
export interface HardcoverAuthorBook extends HardcoverSeriesBook {
  book_series: { position: number | null; series: { id: number; name: string; canonical_id: number | null } | null }[] | null;
}

export interface HardcoverAuthorRecord {
  id: number;
  name: string;
  slug: string;
  books: HardcoverAuthorBook[];
}

/** The answer of a call that may have been refused: `unauthorized` is a key Hardcover no longer accepts. */
export type HardcoverOutcome<T> = { ok: true; value: T } | { ok: false; reason: 'unauthorized' | 'failed' };

const BOOK = `
  id title slug release_date
  image { url }
  contributions(limit: 6) { contribution author { name } }
  audio: editions(where: { reading_format_id: { _eq: 2 } }, order_by: { users_count: desc }, limit: 3) {
    asin release_date contributions(limit: 8) { contribution author { name } }
  }
  ebook: editions(where: { reading_format_id: { _eq: 4 } }, order_by: { users_count: desc }, limit: 1) { isbn_13 release_date }
`;

// The docs recipe for the books a series page shows: one book per position, the most read one,
// with merged and partial books left out. Compilations are asked for apart, one per range.
const SERIES_QUERY = `
  query SeriesVolumes($ids: [Int!]!) {
    series(where: { id: { _in: $ids } }) {
      id name slug is_completed books_count primary_books_count
      main: book_series(
        distinct_on: position
        order_by: [{ position: asc }, { book: { users_count: desc } }]
        where: { book: { canonical_id: { _is_null: true }, is_partial_book: { _eq: false } }, compilation: { _eq: false } }
      ) { position details book { ${BOOK} } }
      omnibus: book_series(
        distinct_on: details
        order_by: [{ details: asc }, { book: { users_count: desc } }]
        where: { book: { canonical_id: { _is_null: true } }, compilation: { _eq: true } }
      ) { position details book { ${BOOK} } }
    }
  }
`;

const MEMBERSHIP_QUERY = `
  query SeriesOfBooks($isbns: [String!]!, $slugs: [String!]!) {
    editions(where: { isbn_13: { _in: $isbns } }, limit: 500) {
      isbn_13
      book { book_series { position series { id name canonical_id } } }
    }
    books(where: { slug: { _in: $slugs } }, limit: 200) {
      slug
      book_series { position series { id name canonical_id } }
    }
  }
`;

const SEARCH_QUERY = `
  query SeriesSearch($q: String!) {
    search(query: $q, query_type: "Series", per_page: 10, page: 1) { results }
  }
`;

// The docs recipe for an author's books: book contributions in the author role, merged and
// partial books left out. Newest first, undated (announced) ones on top, so a prolific author's
// new books are inside the cap of 100.
const AUTHOR_BOOKS_QUERY = `
  query AuthorBooks($slug: String!) {
    authors(where: { slug: { _eq: $slug } }, limit: 1) {
      id name slug
      contributions(
        where: {
          contributable_type: { _eq: "Book" }
          contributor_role: { slug: { _eq: "author" } }
          book: { canonical_id: { _is_null: true }, is_partial_book: { _eq: false } }
        }
        order_by: { book: { release_date: desc_nulls_first } }
        limit: 100
      ) { book { ${BOOK} book_series { position series { id name canonical_id } } } }
    }
  }
`;

const AUTHOR_SEARCH_QUERY = `
  query AuthorSearch($q: String!) {
    search(query: $q, query_type: "Author", per_page: 10, page: 1) { results }
  }
`;

interface MembershipRecord {
  position: number | null;
  series: { id: number; name: string; canonical_id: number | null } | null;
}

/**
 * Hardcover's series data, through the same endpoint, rate limit and throttle as the metadata
 * provider. The key is passed in by the caller from the app's settings and never logged.
 */
@Injectable()
export class HardcoverSeriesClient {
  private readonly logger = new Logger(HardcoverSeriesClient.name);
  private nextAllowedTime = 0;

  async seriesVolumes(ids: number[], apiKey: string): Promise<HardcoverOutcome<HardcoverSeriesRecord[]>> {
    const body = await this.post<{ series?: HardcoverSeriesRecord[] }>('series-volumes', SERIES_QUERY, { ids }, apiKey);
    if (!body.ok) return body;
    return { ok: true, value: body.value.series ?? [] };
  }

  async memberships(isbns: string[], slugs: string[], apiKey: string): Promise<HardcoverOutcome<HardcoverSeriesMembership[]>> {
    const body = await this.post<{
      editions?: { isbn_13: string | null; book: { book_series: MembershipRecord[] } | null }[];
      books?: { slug: string; book_series: MembershipRecord[] }[];
    }>('series-memberships', MEMBERSHIP_QUERY, { isbns, slugs }, apiKey);
    if (!body.ok) return body;
    const rows: HardcoverSeriesMembership[] = [];
    const add = (isbn13: string | null, slug: string | null, records: MembershipRecord[] | undefined) => {
      for (const record of records ?? []) {
        if (!record.series || record.series.canonical_id !== null) continue;
        rows.push({ isbn13, slug, seriesId: record.series.id, seriesName: record.series.name, position: record.position });
      }
    };
    for (const edition of body.value.editions ?? []) add(edition.isbn_13, null, edition.book?.book_series);
    for (const book of body.value.books ?? []) add(null, book.slug, book.book_series);
    return { ok: true, value: rows };
  }

  async searchSeries(name: string, apiKey: string): Promise<HardcoverOutcome<HardcoverSeriesHit[]>> {
    const body = await this.post<{ search?: { results?: { hits?: { document?: Record<string, unknown> }[] } } }>(
      'series-search',
      SEARCH_QUERY,
      { q: name },
      apiKey,
    );
    if (!body.ok) return body;
    const hits = (body.value.search?.results?.hits ?? [])
      .map((hit) => hit.document)
      .filter((doc): doc is Record<string, unknown> => !!doc && Number.isInteger(Number(doc.id)) && typeof doc.name === 'string')
      .map((doc) => ({
        id: Number(doc.id),
        name: doc.name as string,
        authorName: typeof doc.author_name === 'string' ? doc.author_name : null,
        booksCount: typeof doc.books_count === 'number' ? doc.books_count : null,
      }));
    return { ok: true, value: hits };
  }

  async searchAuthors(
    name: string,
    apiKey: string,
  ): Promise<HardcoverOutcome<{ slug: string; name: string; booksCount: number | null; books: string[] }[]>> {
    const body = await this.post<{ search?: { results?: { hits?: { document?: Record<string, unknown> }[] } } }>(
      'author-search',
      AUTHOR_SEARCH_QUERY,
      { q: name },
      apiKey,
    );
    if (!body.ok) return body;
    const hits = (body.value.search?.results?.hits ?? [])
      .map((hit) => hit.document)
      .filter((doc): doc is Record<string, unknown> => !!doc && typeof doc.slug === 'string' && typeof doc.name === 'string')
      .map((doc) => ({
        slug: doc.slug as string,
        name: doc.name as string,
        booksCount: typeof doc.books_count === 'number' ? doc.books_count : null,
        books: Array.isArray(doc.books) ? doc.books.filter((title): title is string => typeof title === 'string').slice(0, 5) : [],
      }));
    return { ok: true, value: hits };
  }

  async authorBooks(slug: string, apiKey: string): Promise<HardcoverOutcome<HardcoverAuthorRecord | null>> {
    const body = await this.post<{
      authors?: { id: number; name: string; slug: string; contributions: { book: HardcoverAuthorBook | null }[] }[];
    }>('author-books', AUTHOR_BOOKS_QUERY, { slug }, apiKey);
    if (!body.ok) return body;
    const author = body.value.authors?.[0];
    if (!author) return { ok: true, value: null };
    const books = author.contributions.map((row) => row.book).filter((book): book is HardcoverAuthorBook => book !== null);
    return { ok: true, value: { id: author.id, name: author.name, slug: author.slug, books } };
  }

  private async throttle(): Promise<void> {
    const now = Date.now();
    const scheduled = Math.max(now, this.nextAllowedTime);
    this.nextAllowedTime = scheduled + PROVIDER_DELAYS_MS.HARDCOVER_RATE_LIMIT;
    if (scheduled > now) await sleep(scheduled - now);
  }

  private async post<T>(op: string, query: string, variables: Record<string, unknown>, apiKey: string): Promise<HardcoverOutcome<T>> {
    await this.throttle();
    const startedAt = Date.now();
    try {
      const res = await fetchWithThrottle(GRAPHQL_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: toBearerAuthorization(apiKey) },
        body: JSON.stringify({ query, variables }),
        signal: buildRequestSignal(PROVIDER_TIMEOUT_MS.DEFAULT),
      });
      if (res.status === 401 || res.status === 403) {
        this.logger.warn(`[hardcover_series] [fail] op=${op} status=${res.status} durationMs=${Date.now() - startedAt} - key refused`);
        return { ok: false, reason: 'unauthorized' };
      }
      if (!res.ok) {
        this.logger.warn(`[hardcover_series] [fail] op=${op} status=${res.status} durationMs=${Date.now() - startedAt} - non-ok response`);
        return { ok: false, reason: 'failed' };
      }
      const body = (await res.json()) as { data?: T; errors?: { message?: string; extensions?: { code?: string } }[] };
      if (body.errors?.length || !body.data) {
        const auth = body.errors?.some((error) => /jwt|auth|access/i.test(`${error.extensions?.code ?? ''} ${error.message ?? ''}`));
        this.logger.warn(
          `[hardcover_series] [fail] op=${op} durationMs=${Date.now() - startedAt} errors=${body.errors?.length ?? 0} - graphql error body`,
        );
        return { ok: false, reason: auth ? 'unauthorized' : 'failed' };
      }
      this.logger.log(`[hardcover_series] [end] op=${op} durationMs=${Date.now() - startedAt}`);
      return { ok: true, value: body.data };
    } catch (error) {
      if (error instanceof ProviderThrottleError) throw error;
      this.logger.warn(`[hardcover_series] [fail] op=${op} durationMs=${Date.now() - startedAt} message="${sanitizeLogError(error)}"`);
      return { ok: false, reason: 'failed' };
    }
  }
}
