import { fetchWithThrottle, parseRetryAfterSeconds } from '../metadata-fetch/fetch-with-throttle';
import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { isWafChallenge } from '../metadata-fetch/providers/goodreads/goodreads.provider';
import { readBoundedText } from '../../common/utils/bounded-response';
import { DISCOVER_HEADERS, DISCOVER_POLITENESS, GOODREADS_BASE_URL, GOODREADS_HOSTS } from './discover.config';
import { DiscoverPace } from './discover-pace';

/** Goodreads asked for proof of a browser: the whole pass stops instead of pressing on. */
export class DiscoverChallengeError extends Error {
  constructor(readonly path: string) {
    super(`bot challenge on ${path}`);
    this.name = 'DiscoverChallengeError';
  }
}

/** Goodreads kept refusing (429 or 5xx) through the retries, or asked for a longer wait than allowed: the whole pass stops. */
export class DiscoverThrottledError extends Error {
  constructor(
    readonly path: string,
    readonly status: number,
  ) {
    super(`throttled on ${path} (HTTP ${status})`);
    this.name = 'DiscoverThrottledError';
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
  /** The longest Retry-After honoured; asked to wait longer, the pass stops instead. */
  maxRetryAfterMs: number;
  /** A larger page is not read. */
  maxPageBytes: number;
  timeoutMs: number;
}

interface Answer {
  status: number;
  body: string;
  retryAfterSeconds?: number;
}

/** Bot-challenge markers in a body. A real page may mention them, so only a refused answer or a page that parsed to nothing is judged by them. */
export function hasChallengeMarkers(body: string): boolean {
  return isWafChallenge(200, body) || /captcha/i.test(body);
}

function isChallenge(status: number, body: string): boolean {
  if (status === 403 || status === 202) return true;
  return (status < 200 || status >= 300) && hasChallengeMarkers(body);
}

function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * One polite Goodreads session: one request at a time, spaced, capped, every retry counted. Sessions
 * sharing a pace (the nightly pass and pages opened on demand) never overlap and keep the spacing between them.
 */
export class DiscoverFetcher {
  private sent = 0;

  constructor(
    private readonly deps: DiscoverFetchDeps = defaultFetchDeps,
    private readonly limits: DiscoverPoliteness = DISCOVER_POLITENESS,
    private readonly pace: DiscoverPace = new DiscoverPace(),
  ) {}

  get requests(): number {
    return this.sent;
  }

  /**
   * The page body, or null for a page that does not exist (404). Throws on a challenge, the cap, a
   * throttle that outlasts the retries, or any other failure. A retry waits at least what Retry-After asks.
   */
  async page(path: string): Promise<string | null> {
    for (let attempt = 0; ; attempt += 1) {
      const { status, body, retryAfterSeconds } = await this.send(path);
      if (status === 404) return null;
      if (isChallenge(status, body)) throw new DiscoverChallengeError(path);
      if (status >= 200 && status < 300) return body;
      if (!isRetryable(status)) throw new Error(`HTTP ${status} on ${path}`);
      const wait = Math.max(this.limits.retryWaitsMs[attempt] ?? 0, (retryAfterSeconds ?? 0) * 1000);
      if (attempt >= this.limits.retryWaitsMs.length || wait > this.limits.maxRetryAfterMs) throw new DiscoverThrottledError(path, status);
      await this.deps.sleep(wait);
    }
  }

  private send(path: string): Promise<Answer> {
    return this.pace.exclusive(() => this.sendNow(path));
  }

  private async sendNow(path: string): Promise<Answer> {
    if (this.sent >= this.limits.maxRequestsPerRun) throw new DiscoverRequestCapError(this.limits.maxRequestsPerRun);
    if (this.pace.lastSentAt !== null) {
      const wait = this.pace.lastSentAt + this.limits.spacingMs - this.deps.now();
      if (wait > 0) await this.deps.sleep(wait);
    }
    this.sent += 1;
    this.pace.lastSentAt = this.deps.now();
    try {
      const res = await this.deps.fetch(`${GOODREADS_BASE_URL}${path}`, {
        headers: DISCOVER_HEADERS,
        redirect: 'follow',
        signal: AbortSignal.timeout(this.limits.timeoutMs),
      });
      const host = new URL(res.url).hostname;
      if (!GOODREADS_HOSTS.includes(host)) {
        void res.body?.cancel().catch(() => undefined);
        throw new Error(`redirected off Goodreads to ${host}`);
      }
      return {
        status: res.status,
        body: await readBoundedText(res, this.limits.maxPageBytes),
        retryAfterSeconds: parseRetryAfterSeconds(res.headers.get('retry-after')),
      };
    } catch (err) {
      if (err instanceof ProviderThrottleError) return { status: 429, body: '', retryAfterSeconds: err.retryAfterSeconds };
      throw err;
    } finally {
      this.pace.lastSentAt = this.deps.now();
    }
  }
}
