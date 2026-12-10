import { describe, expect, it, vi } from 'vitest';

import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { DiscoverChallengeError, DiscoverFetcher, DiscoverRequestCapError, type DiscoverFetchDeps } from './discover-fetcher';

type Answer = { status: number; body?: string } | Error;

function setup(answers: Answer[], cap = 120) {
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
      return Promise.resolve(new Response(answer.body ?? '', { status: answer.status }));
    }),
  };
  const fetcher = new DiscoverFetcher(deps, { spacingMs: 6_000, maxRequestsPerRun: cap, retryWaitsMs: [30_000, 60_000], timeoutMs: 1_000 });
  return { fetcher, waits, urls };
}

describe('DiscoverFetcher', () => {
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

  it('gives up after the second retry', async () => {
    const { fetcher } = setup([{ status: 500 }, { status: 502 }, { status: 503 }, { status: 200 }]);
    await expect(fetcher.page('/x')).rejects.toThrow('HTTP 503 on /x');
    expect(fetcher.requests).toBe(3);
  });

  it.each([
    ['a 202 challenge page', { status: 202 }],
    ['a 403', { status: 403 }],
    ['a captcha in a 200 page', { status: 200, body: '<form id="captcha-form"></form>' }],
    ['the AWS WAF script', { status: 200, body: '<script>window.awsWafCookieDomainList = []</script>' }],
  ])('stops on %s without retrying', async (_, answer) => {
    const { fetcher } = setup([answer]);
    await expect(fetcher.page('/genres/most_read/fantasy')).rejects.toBeInstanceOf(DiscoverChallengeError);
    expect(fetcher.requests).toBe(1);
  });

  it('refuses to send past the cap, retries included', async () => {
    const { fetcher } = setup([{ status: 200 }, { status: 503 }, { status: 200 }], 2);
    await fetcher.page('/a');
    await expect(fetcher.page('/b')).rejects.toBeInstanceOf(DiscoverRequestCapError);
    expect(fetcher.requests).toBe(2);
  });
});
