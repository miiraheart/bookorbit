import { Injectable } from '@nestjs/common';

import { HardcoverPace } from '../../common/provider-pace/hardcover-pace';
import { toBearerAuthorization } from '../../common/utils/bearer-token.utils';
import { fetchWithThrottle } from '../metadata-fetch/fetch-with-throttle';
import { PROVIDER_TIMEOUT_MS } from '../metadata-fetch/providers/provider-constants';
import { buildRequestSignal } from '../metadata-fetch/providers/provider-utils';
import type { HardcoverSeriesAnswer, HardcoverSeriesBookRow } from './hardcover-catalog';

const GRAPHQL_ENDPOINT = 'https://api.hardcover.app/v1/graphql';
/** Rows of one series per call; well under the 1,000 a query may return. */
export const SERIES_PAGE_SIZE = 500;

const SERIES_FIELDS = 'id name slug books_count primary_books_count is_completed canonical_id';

const SERIES_BY_NAME_QUERY = `
  query SeriesByName($name: String!) {
    series(where: { name: { _eq: $name } }, limit: 10) { ${SERIES_FIELDS} }
  }
`;

/** Hardcover answers credits in no order, so the writers are asked for alone: the same roles as `mainAuthors`. */
const WRITERS = `where: { _or: [{ contribution: { _is_null: true } }, { contribution: { _in: ["", "Author"] } }] }, order_by: { id: asc }`;

const SERIES_BOOKS_QUERY = `
  query SeriesBooks($id: Int!, $limit: Int!, $offset: Int!) {
    series_by_pk(id: $id) {
      ${SERIES_FIELDS}
      book_series(order_by: [{ position: asc_nulls_last }, { id: asc }], limit: $limit, offset: $offset) {
        position details featured compilation
        book { id slug title release_date release_year users_count canonical_id is_partial_book book_category_id
          image { url }
          contributions(${WRITERS}, limit: 8) { contribution author { id name } }
          default_ebook_edition { isbn_13 }
          default_physical_edition { isbn_13 }
        }
      }
    }
  }
`;

/** Why the catalogue could not read a provider; stable words the Jobs page translates. */
export type SeriesCatalogErrorCode = 'provider_disabled' | 'provider_unavailable';

export class SeriesCatalogProviderError extends Error {
  constructor(readonly code: SeriesCatalogErrorCode) {
    super(code);
    this.name = 'SeriesCatalogProviderError';
  }
}

/**
 * Hardcover as the series catalogue reads it, with the server's own key and so through the shared
 * pace. A request to slow down is let through as `ProviderThrottleError`, so the run can pause.
 */
@Injectable()
export class HardcoverCatalogClient {
  constructor(private readonly pace: HardcoverPace) {}

  /** The series that carry exactly this name, stubs included; picking one is the caller's. */
  async seriesByName(name: string, apiKey: string): Promise<Omit<HardcoverSeriesAnswer, 'book_series'>[]> {
    const data = await this.post<{ series?: Omit<HardcoverSeriesAnswer, 'book_series'>[] }>(SERIES_BY_NAME_QUERY, { name }, apiKey);
    if (!Array.isArray(data.series)) throw new SeriesCatalogProviderError('provider_unavailable');
    return data.series;
  }

  /** One series with every book row, read page by page to the end, and how many calls that took. */
  async seriesWithBooks(id: number, apiKey: string): Promise<{ series: HardcoverSeriesAnswer; calls: number }> {
    const rows: HardcoverSeriesBookRow[] = [];
    let series: HardcoverSeriesAnswer | null = null;
    let calls = 0;
    for (let offset = 0; ; offset += SERIES_PAGE_SIZE) {
      const data = await this.post<{ series_by_pk?: HardcoverSeriesAnswer | null }>(
        SERIES_BOOKS_QUERY,
        { id, limit: SERIES_PAGE_SIZE, offset },
        apiKey,
      );
      calls++;
      const page = data.series_by_pk;
      if (!page || !Array.isArray(page.book_series)) throw new SeriesCatalogProviderError('provider_unavailable');
      series ??= page;
      rows.push(...page.book_series);
      if (page.book_series.length < SERIES_PAGE_SIZE) break;
    }
    return { series: { ...series, book_series: rows }, calls };
  }

  private async post<T>(query: string, variables: Record<string, unknown>, apiKey: string): Promise<T> {
    const res = await this.pace.run(() =>
      fetchWithThrottle(GRAPHQL_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: toBearerAuthorization(apiKey) },
        body: JSON.stringify({ query, variables }),
        signal: buildRequestSignal(PROVIDER_TIMEOUT_MS.DEFAULT),
      }),
    );
    this.pace.observe(res.headers);
    if (res.status === 401 || res.status === 403) throw new SeriesCatalogProviderError('provider_disabled');
    if (!res.ok) throw new SeriesCatalogProviderError('provider_unavailable');
    const body = (await res.json().catch(() => null)) as { data?: T | null; errors?: unknown } | null;
    if (!body || body.errors !== undefined || !body.data) throw new SeriesCatalogProviderError('provider_unavailable');
    return body.data;
  }
}
