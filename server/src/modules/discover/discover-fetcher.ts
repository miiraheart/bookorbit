import { fetchWithThrottle } from '../metadata-fetch/fetch-with-throttle';
import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { isWafChallenge } from '../metadata-fetch/providers/goodreads/goodreads.provider';
import { DISCOVER_HEADERS, DISCOVER_POLITENESS, GOODREADS_BASE_URL } from './discover.config';

/** Goodreads asked for proof of a browser: the whole pass stops instead of pressing on. */
export class DiscoverChallengeError extends Error {
  constructor(readonly path: string) {
    super(`bot challenge on ${path}`);
    this.name = 'DiscoverChallengeError';
  }
}

/** The run spent its request budget: the remaining feeds keep their previous rows. */
export class DiscoverRequestCapError extends Error {
  constructor(cap: number) {
    super(`request cap of ${cap} reached`);
    this.name = 'DiscoverRequestCapError';
  }
}

export interface DiscoverFetchDeps {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export const defaultFetchDeps: DiscoverFetchDeps = {
  fetch: (url, init) => fetchWithThrottle(url, init),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};

export interface DiscoverPoliteness {
  spacingMs: number;
  maxRequestsPerRun: number;
  retryWaitsMs: readonly number[];
  timeoutMs: number;
}

function isChallenge(status: number, body: string): boolean {
  return status === 403 || isWafChallenge(status, body) || /captcha/i.test(body);
}

function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

/** One polite Goodreads session per refresh run: one request at a time, spaced, capped, every retry counted. */
export class DiscoverFetcher {
  private sent = 0;
  private lastSentAt: number | null = null;

  constructor(
    private readonly deps: DiscoverFetchDeps = defaultFetchDeps,
    private readonly limits: DiscoverPoliteness = DISCOVER_POLITENESS,
  ) {}

  get requests(): number {
    return this.sent;
  }

  /** The page body, or null for a page that does not exist (404). Throws on a challenge, the cap, or a failure after the retries. */
  async page(path: string): Promise<string | null> {
    for (let attempt = 0; ; attempt += 1) {
      const { status, body } = await this.send(path);
      if (status === 404) return null;
      if (isChallenge(status, body)) throw new DiscoverChallengeError(path);
      if (status >= 200 && status < 300) return body;
      if (!isRetryable(status) || attempt >= this.limits.retryWaitsMs.length) throw new Error(`HTTP ${status} on ${path}`);
      await this.deps.sleep(this.limits.retryWaitsMs[attempt]);
    }
  }

  private async send(path: string): Promise<{ status: number; body: string }> {
    if (this.sent >= this.limits.maxRequestsPerRun) throw new DiscoverRequestCapError(this.limits.maxRequestsPerRun);
    if (this.lastSentAt !== null) {
      const wait = this.lastSentAt + this.limits.spacingMs - this.deps.now();
      if (wait > 0) await this.deps.sleep(wait);
    }
    this.sent += 1;
    this.lastSentAt = this.deps.now();
    try {
      const res = await this.deps.fetch(`${GOODREADS_BASE_URL}${path}`, {
        headers: DISCOVER_HEADERS,
        redirect: 'follow',
        signal: AbortSignal.timeout(this.limits.timeoutMs),
      });
      return { status: res.status, body: await res.text() };
    } catch (err) {
      if (err instanceof ProviderThrottleError) return { status: 429, body: '' };
      throw err;
    } finally {
      this.lastSentAt = this.deps.now();
    }
  }
}
