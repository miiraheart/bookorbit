vi.mock('dns/promises', () => ({ lookup: vi.fn() }));
vi.mock('./safe-fetch', async (importOriginal) => {
  const original = await importOriginal<typeof import('./safe-fetch')>();
  return { ...original, safeFetch: vi.fn(original.safeFetch) };
});
/** The pinned path uses undici's fetch; what is under test is the redirect handling, not the socket. */
vi.mock('undici', async (importOriginal) => ({
  ...(await importOriginal<typeof import('undici')>()),
  fetch: (...args: Parameters<typeof fetch>) => fetch(...args),
}));

import { lookup } from 'dns/promises';

import { requestRemoteImage, TooManyRedirectsException } from './remote-image';
import { safeFetch } from './safe-fetch';

const OPTIONS = { timeoutMs: 5_000, maxRedirects: 2, headers: { Accept: 'image/*' } };

function redirectTo(location?: string): Response {
  return new Response('moved', { status: 302, headers: location ? { location } : {} });
}

describe('requestRemoteImage', () => {
  const originalFetch = global.fetch;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.mocked(safeFetch).mockClear();
    vi.mocked(lookup).mockReset();
    vi.mocked(lookup).mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as never);
    fetchMock = vi.fn();
    global.fetch = fetchMock as never;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('checks and pins the address on every hop, without a network profile', async () => {
    fetchMock.mockResolvedValueOnce(redirectTo('/images/cover.jpg')).mockResolvedValueOnce(new Response('picture'));

    const response = await requestRemoteImage('https://covers.example.com/start', OPTIONS);

    await expect(response.text()).resolves.toBe('picture');
    expect(vi.mocked(safeFetch).mock.calls.map(([url]) => url)).toEqual([
      'https://covers.example.com/start',
      'https://covers.example.com/images/cover.jpg',
    ]);
    for (const [, init, options] of vi.mocked(safeFetch).mock.calls) {
      expect(init).toMatchObject({ redirect: 'manual', headers: OPTIONS.headers });
      expect(options).toEqual({ allowPrivate: false, blockLinkLocal: false, profile: null, pinResolvedAddress: true });
    }
  });

  it.each(['http://127.0.0.1/cover.jpg', 'http://169.254.169.254/latest', 'http://[::ffff:10.0.0.1]/cover.jpg', 'file:///etc/hosts'])(
    'does not follow a redirect to %s',
    async (location) => {
      fetchMock.mockResolvedValueOnce(redirectTo(location));

      await expect(requestRemoteImage('https://covers.example.com/start', OPTIONS)).rejects.toThrow(/private|http or https/);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it('reaches a private address only when allowed, and never a link-local one', async () => {
    fetchMock.mockResolvedValue(new Response('picture'));

    await expect(requestRemoteImage('http://10.0.0.5/cover.jpg', OPTIONS)).rejects.toThrow('private');
    await expect(requestRemoteImage('http://10.0.0.5/cover.jpg', { ...OPTIONS, mayBePrivate: () => true })).resolves.toBeInstanceOf(Response);
    await expect(requestRemoteImage('http://169.254.169.254/', { ...OPTIONS, mayBePrivate: () => true })).rejects.toThrow('link-local');
  });

  it('asks again for every redirect whether the address may be private', async () => {
    fetchMock.mockResolvedValueOnce(redirectTo('http://10.0.0.6/cover.jpg'));
    const mayBePrivate = (url: string) => url.startsWith('http://10.0.0.5/');

    await expect(requestRemoteImage('http://10.0.0.5/cover.jpg', { ...OPTIONS, mayBePrivate })).rejects.toThrow('private');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('closes the body of a refusal and still reports its status', async () => {
    const refusal = new Response('not here', { status: 404 });
    const cancel = vi.spyOn(refusal.body!, 'cancel');
    fetchMock.mockResolvedValueOnce(refusal);

    await expect(requestRemoteImage('https://covers.example.com/gone', OPTIONS)).resolves.toMatchObject({ status: 404 });
    expect(cancel).toHaveBeenCalled();
  });

  it('stops at the redirect limit and at a redirect without a location', async () => {
    for (let hop = 0; hop < 3; hop++) fetchMock.mockResolvedValueOnce(redirectTo('/again'));
    await expect(requestRemoteImage('https://covers.example.com/start', OPTIONS)).rejects.toBeInstanceOf(TooManyRedirectsException);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    fetchMock.mockResolvedValueOnce(redirectTo());
    await expect(requestRemoteImage('https://covers.example.com/start', OPTIONS)).rejects.toThrow('Image redirect is missing location');
  });
});
