import { describe, expect, it, vi } from 'vitest';

import { ResponseTooLargeError } from '../../common/utils/bounded-response';
import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { DiscoverChallengeError, DiscoverFetcher, DiscoverRequestCapError, DiscoverThrottledError, type DiscoverFetchDeps } from './discover-fetcher';
import { DiscoverPace, DiscoverPausedError } from './discover-pace';

type Answer = { status: number; body?: string; headers?: Record<string, string>; url?: string } | Error;

function setup(answers: Answer[], cap = 120, pace = new DiscoverPace()) {
  let clock = 0;
  const waits: number[] = [];
  const urls: string[] = [];
  const deps: DiscoverFetchDeps = {
    now: () => clock,
    sleep: vi.fn((ms: number) => {
      waits.push(ms);
      clock += ms;
      return Promise.resolve();
    }),
    fetch: vi.fn((url: string) => {
      urls.push(url);
      clock += 100;
      const answer = answers.shift() ?? { status: 200, body: '<html>ok</html>' };
      if (answer instanceof Error) return Promise.reject(answer);
      const res = new Response(answer.body ?? '', { status: answer.status, headers: answer.headers });
      Object.defineProperty(res, 'url', { value: answer.url ?? url });
      return Promise.resolve(res);
    }),
  };
  const fetcher = new DiscoverFetcher(
    deps,
    {
      spacingMs: 6_000,
      maxRequestsPerRun: cap,
      retryWaitsMs: [30_000, 60_000],
      maxRetryAfterMs: 120_000,
      maxPageBytes: 1_000,
      timeoutMs: 1_000,
    },
    pace,
  );
  return { fetcher, waits, urls };
}

describe('DiscoverFetcher', () => {
  it('sends nothing while the shared pace is paused, and resumes after it', async () => {
    const pace = new DiscoverPace();
    pace.pause(10_000);
    const { fetcher, urls } = setup([], 120, pace);
    await expect(fetcher.page('/genres/most_read/fantasy')).rejects.toBeInstanceOf(DiscoverPausedError);
    expect(urls).toEqual([]);
    pace.pausedUntil = 0;
    await fetcher.page('/genres/most_read/fantasy');
    expect(urls).toHaveLength(1);
  });

  it('sends one request at a time, six seconds apart', async () => {
    const { fetcher, waits, urls } = setup([]);
    await fetcher.page('/genres/most_read/fantasy');
    await fetcher.page('/genres/most_read/horror');
    expect(urls).toEqual(['https://www.goodreads.com/genres/most_read/fantasy', 'https://www.goodreads.com/genres/most_read/horror']);
    expect(waits).toEqual([6_000]);
    expect(fetcher.requests).toBe(2);
  });

  it('answers null for a page that does not exist', async () => {
    const { fetcher } = setup([{ status: 404 }]);
    await expect(fetcher.page('/choiceawards/best-books-2027')).resolves.toBeNull();
  });

  it('retries a 5xx and a 429 at most twice, waiting 30 then 60 seconds, every try counted', async () => {
    const { fetcher, waits } = setup([{ status: 503 }, new ProviderThrottleError(), { status: 200, body: 'page' }]);
    await expect(fetcher.page('/award/show/13-booker-prize')).resolves.toBe('page');
    expect(waits).toEqual([30_000, 60_000]);
    expect(fetcher.requests).toBe(3);
  });

  it('gives up after the second retry with a throttle that stops the pass', async () => {
    const { fetcher } = setup([{ status: 500 }, { status: 502 }, { status: 503 }, { status: 200 }]);
    const failure = fetcher.page('/x');
    await expect(failure).rejects.toBeInstanceOf(DiscoverThrottledError);
    await expect(failure).rejects.toThrow('throttled on /x (HTTP 503)');
    expect(fetcher.requests).toBe(3);
  });

  it('waits what Retry-After asks when it is longer than the planned wait', async () => {
    const { fetcher, waits } = setup([
      new ProviderThrottleError(90),
      { status: 503, headers: { 'retry-after': '75' } },
      { status: 200, body: 'page' },
    ]);
    await expect(fetcher.page('/x')).resolves.toBe('page');
    expect(waits).toEqual([90_000, 75_000]);
  });

  it('stops at once, without retrying, when Retry-After asks for more than two minutes', async () => {
    const { fetcher, waits } = setup([new ProviderThrottleError(600), { status: 200 }]);
    await expect(fetcher.page('/x')).rejects.toBeInstanceOf(DiscoverThrottledError);
    expect(fetcher.requests).toBe(1);
    expect(waits).toEqual([]);
  });

  it('does not retry a plain client error', async () => {
    const { fetcher } = setup([{ status: 410 }]);
    await expect(fetcher.page('/x')).rejects.toThrow('HTTP 410 on /x');
    expect(fetcher.requests).toBe(1);
  });

  it.each([
    ['a 202 challenge page', { status: 202 }],
    ['a 403', { status: 403 }],
    ['a captcha in a refused page', { status: 503, body: '<form id="captcha-form"></form>' }],
    ['the AWS WAF script in a refused page', { status: 405, body: '<script>window.awsWafCookieDomainList = []</script>' }],
  ])('stops on %s without retrying', async (_, answer) => {
    const { fetcher } = setup([answer]);
    await expect(fetcher.page('/genres/most_read/fantasy')).rejects.toBeInstanceOf(DiscoverChallengeError);
    expect(fetcher.requests).toBe(1);
  });

  it('hands back a 200 page that mentions a captcha, for its parser to judge', async () => {
    const body = '<html><script>var captcha = null;</script></html>';
    const { fetcher } = setup([{ status: 200, body }]);
    await expect(fetcher.page('/genres/most_read/fantasy')).resolves.toBe(body);
  });

  it('follows a redirect that stays on Goodreads, one hop at a time', async () => {
    const { fetcher, urls } = setup([
      { status: 301, headers: { location: 'https://goodreads.com/award/show/13-booker-prize' } },
      { status: 200, body: 'page' },
    ]);
    await expect(fetcher.page('/award/show/13-booker-prize')).resolves.toBe('page');
    expect(urls).toEqual(['https://www.goodreads.com/award/show/13-booker-prize', 'https://goodreads.com/award/show/13-booker-prize']);
  });

  it('never sends anything to a host a redirect points off Goodreads', async () => {
    const { fetcher, urls } = setup([{ status: 302, headers: { location: 'https://www.goodreads.com.example.net/x' } }]);
    await expect(fetcher.page('/x')).rejects.toThrow('redirected off www.goodreads.com to https://www.goodreads.com.example.net');
    expect(urls).toEqual(['https://www.goodreads.com/x']);
    expect(fetcher.requests).toBe(1);
  });

  it('never follows a redirect to plain http or another port, even on Goodreads', async () => {
    for (const location of ['http://www.goodreads.com/x', 'https://www.goodreads.com:8443/x']) {
      const { fetcher, urls } = setup([{ status: 301, headers: { location } }]);
      await expect(fetcher.page('/x')).rejects.toThrow(/redirected off www.goodreads.com/);
      expect(urls).toHaveLength(1);
    }
  });

  it('counts every hop it sends against the request cap', async () => {
    const { fetcher } = setup([
      { status: 301, headers: { location: '/y' } },
      { status: 200, body: 'page' },
    ]);
    await fetcher.page('/x');
    expect(fetcher.requests).toBe(2);
  });

  it('gives up after five redirects', async () => {
    const hop = { status: 302, headers: { location: '/x' } };
    const { fetcher, urls } = setup([hop, hop, hop, hop, hop, hop, hop]);
    await expect(fetcher.page('/x')).rejects.toThrow('too many redirects from www.goodreads.com');
    expect(urls).toHaveLength(6);
  });

  it('does not read a page past the size cap', async () => {
    const { fetcher } = setup([{ status: 200, body: 'x'.repeat(1_001) }]);
    await expect(fetcher.page('/x')).rejects.toBeInstanceOf(ResponseTooLargeError);
  });

  it('refuses to send past the cap, retries included', async () => {
    const { fetcher } = setup([{ status: 200 }, { status: 503 }, { status: 200 }], 2);
    await fetcher.page('/a');
    await expect(fetcher.page('/b')).rejects.toBeInstanceOf(DiscoverRequestCapError);
    expect(fetcher.requests).toBe(2);
  });
});
