import { describe, expect, it, vi } from 'vitest';

import { DiscoverFetcher } from './discover-fetcher';
import { LIVRADDICT_ORIGIN } from './discover.config';
import { canProxy, maskProxy, proxiesByHost, proxyProblem } from './discover-source-proxy';
import { normalizeSources } from './discover-sources';

const resolve = (table: Record<string, string[]>) => (host: string) => Promise.resolve(table[host] ?? []);

describe('A source proxy', () => {
  it('takes only an http(s) proxy on BookOrbit’s own networks, a container name or a private address', async () => {
    const names = resolve({ gluetun: ['172.20.0.5'], 'proxy.example.com': ['93.184.216.34'] });
    expect(await proxyProblem('http://gluetun:8888', names)).toBeNull();
    expect(await proxyProblem('http://10.0.0.2:3128', names)).toBeNull();
    expect(await proxyProblem('http://user:pass@gluetun:8888', names)).toBeNull();
    expect(await proxyProblem('http://proxy.example.com:8080', names)).toContain("must be on BookOrbit's own networks");
    expect(await proxyProblem('http://8.8.8.8:3128', names)).toContain("must be on BookOrbit's own networks");
    expect(await proxyProblem('socks5://gluetun:1080', names)).toBe('must be an http or https address');
    expect(await proxyProblem('http://gluetun:8888/path', names)).toBe('must be only a scheme, a host and a port');
    expect(await proxyProblem('http://nowhere:8888', names)).toContain('does not resolve');
    expect(await proxyProblem('not a url', names)).toBe('is not a URL');
  });

  it('is offered only to sources with a host of their own, never to the Goodreads ones, and shows no password', () => {
    expect(canProxy('livraddict')).toBe(true);
    expect(canProxy('noosfere')).toBe(true);
    expect(canProxy('goodreads-charts')).toBe(false);
    expect(maskProxy('http://user:secret@gluetun:8888')).toBe('http://user:***@gluetun:8888');
    expect(maskProxy('http://gluetun:8888')).toBe('http://gluetun:8888');
    expect(proxiesByHost({ livraddict: 'http://gluetun:8888' })).toEqual(new Map([['www.livraddict.com', 'http://gluetun:8888']]));
    expect(
      normalizeSources({ proxies: { livraddict: 'http://gluetun:8888', 'goodreads-charts': 'http://gluetun:8888', bogus: 'x' } }).proxies,
    ).toEqual({
      livraddict: 'http://gluetun:8888',
    });
    expect(normalizeSources({}).proxies).toBeUndefined();
  });

  it("sends only the proxied source's requests through its proxy, each request on its own", async () => {
    const calls: [string, string | undefined][] = [];
    const deps = {
      now: () => 0,
      sleep: () => Promise.resolve(),
      fetch: vi.fn((url: string, _init: RequestInit, proxyUrl?: string) => {
        calls.push([url, proxyUrl]);
        const res = new Response('<html>ok</html>', { status: 200 });
        Object.defineProperty(res, 'url', { value: url });
        return Promise.resolve(res);
      }),
    };
    const fetcher = new DiscoverFetcher(deps, {
      spacingMs: 0,
      maxRequestsPerRun: 5,
      retryWaitsMs: [],
      maxRetryAfterMs: 0,
      maxPageBytes: 10_000,
      timeoutMs: 1000,
    }).through(proxiesByHost({ livraddict: 'http://gluetun:8888' }));
    await fetcher.page('/biblio/toplivres.php?g=Fantasy', LIVRADDICT_ORIGIN);
    await fetcher.page('/book/most_read');
    expect(calls).toEqual([
      ['https://www.livraddict.com/biblio/toplivres.php?g=Fantasy', 'http://gluetun:8888'],
      ['https://www.goodreads.com/book/most_read', undefined],
    ]);
  });
});
