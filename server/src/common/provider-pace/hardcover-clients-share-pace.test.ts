import { HardcoverAuthorClient } from '../../modules/author-works/hardcover-author.client';
import * as fetchWithThrottleModule from '../../modules/metadata-fetch/fetch-with-throttle';
import { ProviderThrottleError } from '../../modules/metadata-fetch/provider-throttle.error';
import { HardcoverClient } from '../../modules/metadata-fetch/providers/hardcover/hardcover.client';
import { testHardcoverPace } from '../test-utils/test-hardcover-pace';
import { runAsBackgroundWork } from './pace-lane';

vi.mock('../../modules/metadata-fetch/fetch-with-throttle', () => ({ fetchWithThrottle: vi.fn() }));

const answer = (data: unknown) => ({ ok: true, status: 200, headers: new Headers(), json: () => Promise.resolve({ data }) }) as Response;

describe('Hardcover clients on the shared key', () => {
  beforeEach(() => {
    vi.mocked(fetchWithThrottleModule.fetchWithThrottle).mockReset();
  });

  it('stop Author Works without a request when metadata fetch was told to slow down', async () => {
    const fetch = vi.mocked(fetchWithThrottleModule.fetchWithThrottle);
    const pace = testHardcoverPace();
    const metadata = new HardcoverClient(pace);
    const authorWorks = new HardcoverAuthorClient(pace);

    fetch.mockRejectedValueOnce(new ProviderThrottleError(45));
    await expect(metadata.searchByIsbn('9780441013593', 'key')).rejects.toBeInstanceOf(ProviderThrottleError);
    await expect(authorWorks.ownedBooks(['9780441013593'], [], 'key')).rejects.toBeInstanceOf(ProviderThrottleError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('stop metadata fetch without a request when Author Works was told to slow down', async () => {
    const fetch = vi.mocked(fetchWithThrottleModule.fetchWithThrottle);
    const pace = testHardcoverPace();
    const metadata = new HardcoverClient(pace);
    const authorWorks = new HardcoverAuthorClient(pace);

    fetch.mockRejectedValueOnce(new ProviderThrottleError(45));
    await expect(authorWorks.ownedBooks(['9780441013593'], [], 'key')).rejects.toBeInstanceOf(ProviderThrottleError);
    await expect(metadata.searchByIsbn('9780441013593', 'key')).rejects.toBeInstanceOf(ProviderThrottleError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('let an Author Works page that was closed leave the queue, with an error rather than an empty answer', async () => {
    const fetch = vi.mocked(fetchWithThrottleModule.fetchWithThrottle);
    fetch.mockResolvedValue(answer({ books: [], editions: [] }));
    const pace = testHardcoverPace();
    const metadata = new HardcoverClient(pace);
    const authorWorks = new HardcoverAuthorClient(pace);
    const closed = new AbortController();

    const first = metadata.searchByIsbn('1', 'key');
    const gone = authorWorks.ownedBooks(['9780441013593'], [], 'key', closed.signal);
    closed.abort();

    await expect(gone).rejects.toThrow();
    await first;
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('send a person waiting on Author Works before the metadata job queued ahead of them', async () => {
    const fetch = vi.mocked(fetchWithThrottleModule.fetchWithThrottle);
    const order: string[] = [];
    fetch.mockImplementation((_url, init) => {
      const body = JSON.parse(init?.body as string) as { variables: Record<string, unknown> };
      order.push('isbns' in body.variables ? 'author-works' : `metadata ${String(body.variables.isbn)}`);
      return Promise.resolve(answer({ books: [], editions: [] }));
    });
    const pace = testHardcoverPace();
    const metadata = new HardcoverClient(pace);
    const authorWorks = new HardcoverAuthorClient(pace);

    const job = runAsBackgroundWork(() => Promise.all(['1', '2', '3'].map((isbn) => metadata.searchByIsbn(isbn, 'key'))));
    const person = authorWorks.ownedBooks(['9780441013593'], [], 'key');
    await Promise.all([job, person]);

    expect(order).toEqual(['metadata 1', 'author-works', 'metadata 2', 'metadata 3']);
  });
});
