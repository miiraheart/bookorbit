import * as fetchWithThrottleModule from '../metadata-fetch/fetch-with-throttle';
import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { testHardcoverPace } from '../../common/test-utils/test-hardcover-pace';
import { HardcoverCatalogClient, SeriesCatalogProviderError } from './hardcover-catalog.client';

vi.mock('../metadata-fetch/fetch-with-throttle', () => ({ fetchWithThrottle: vi.fn() }));

const answer = (data: unknown, status = 200) =>
  ({ ok: status < 400, status, headers: new Headers(), json: () => Promise.resolve({ data }) }) as Response;

const row = (position: number) => ({
  position,
  details: String(position),
  featured: true,
  compilation: false,
  book: {
    id: position,
    slug: `b${position}`,
    title: `Book ${position}`,
    release_date: null,
    release_year: null,
    users_count: 1,
    canonical_id: null,
    is_partial_book: false,
    book_category_id: 1,
  },
});

describe('HardcoverCatalogClient', () => {
  const fetch = vi.mocked(fetchWithThrottleModule.fetchWithThrottle);
  beforeEach(() => fetch.mockReset());

  it('asks for the series that carry a name, by exact name', async () => {
    fetch.mockResolvedValueOnce(answer({ series: [{ id: 1097, name: 'The Wheel of Time', canonical_id: null }] }));
    const client = new HardcoverCatalogClient(testHardcoverPace());

    const series = await client.seriesByName('The Wheel of Time', 'key');

    expect(series).toEqual([expect.objectContaining({ id: 1097 })]);
    const body = JSON.parse(fetch.mock.calls[0]![1]!.body as string) as { variables: Record<string, unknown> };
    expect(body.variables).toEqual({ name: 'The Wheel of Time' });
  });

  it('asks for writers only and in a fixed order, so a long list of narrators never pushes the writer out', async () => {
    fetch.mockResolvedValueOnce(answer({ series_by_pk: { id: 1097, name: 'The Wheel of Time', book_series: [row(1)] } }));

    await new HardcoverCatalogClient(testHardcoverPace()).seriesWithBooks(1097, 'key');

    const { query } = JSON.parse(fetch.mock.calls[0]![1]!.body as string) as { query: string };
    expect(query).toContain(
      'contributions(where: { _or: [{ contribution: { _is_null: true } }, { contribution: { _in: ["", "Author"] } }] }, order_by: { id: asc }, limit: 8)',
    );
  });

  it('reads a series to its end, a page at a time, and says how many calls it took', async () => {
    const page = Array.from({ length: 500 }, (_, i) => row(i));
    fetch
      .mockResolvedValueOnce(answer({ series_by_pk: { id: 1097, name: 'The Wheel of Time', book_series: page } }))
      .mockResolvedValueOnce(answer({ series_by_pk: { id: 1097, name: 'The Wheel of Time', book_series: [row(500)] } }));
    const client = new HardcoverCatalogClient(testHardcoverPace());

    const { series, calls } = await client.seriesWithBooks(1097, 'key');

    expect(series.book_series).toHaveLength(501);
    expect(calls).toBe(2);
    const offsets = fetch.mock.calls.map(([, init]) => (JSON.parse(init!.body as string) as { variables: { offset: number } }).variables.offset);
    expect(offsets).toEqual([0, 500]);
  });

  it('calls a refused key a disabled provider, and an unreadable answer an unavailable one', async () => {
    const client = new HardcoverCatalogClient(testHardcoverPace());
    fetch.mockResolvedValueOnce(answer(null, 401));
    await expect(client.seriesByName('Dune', 'key')).rejects.toEqual(new SeriesCatalogProviderError('provider_disabled'));
    fetch.mockResolvedValueOnce({ ok: true, status: 200, headers: new Headers(), json: () => Promise.resolve({ errors: [{}] }) } as Response);
    await expect(client.seriesByName('Dune', 'key')).rejects.toEqual(new SeriesCatalogProviderError('provider_unavailable'));
  });

  it('lets a request to slow down through, so the run can pause', async () => {
    fetch.mockRejectedValueOnce(new ProviderThrottleError(30));
    await expect(new HardcoverCatalogClient(testHardcoverPace()).seriesByName('Dune', 'key')).rejects.toBeInstanceOf(ProviderThrottleError);
  });
});
