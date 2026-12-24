import { fetchWithThrottle, parseRetryAfterSeconds } from '../metadata-fetch/fetch-with-throttle';
import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { isWafChallenge } from '../metadata-fetch/providers/goodreads/goodreads.provider';
import { readBoundedBytes, readBoundedText } from '../../common/utils/bounded-response';
import { safeFetch } from '../../common/utils/safe-fetch';
import { DISCOVER_HEADERS, DISCOVER_POLITENESS, GOODREADS_ORIGIN, type DiscoverOrigin } from './discover.config';
import { DiscoverPace, DiscoverPausedError } from './discover-pace';

/**
 * A site asked for proof of a browser. On Goodreads the whole pass stops instead of pressing on, except in the book
 * checks after it, which stop only themselves; another site stops only its own source.
 */
export class DiscoverChallengeError extends Error {
  constructor(
    readonly path: string,
    readonly host = GOODREADS_HOST,
  ) {
    super(host === GOODREADS_HOST ? `bot challenge on ${path}` : `bot challenge on ${host}${path}`);
    this.name = 'DiscoverChallengeError';
  }
}

/**
 * Goodreads kept refusing (429 or 5xx) through the retries, or asked for a longer wait than allowed: the whole pass
 * stops, except in the book checks after it, which stop only themselves.
 */
export class DiscoverThrottledError extends Error {
  constructor(
    readonly path: string,
    readonly status: number,
    readonly host = GOODREADS_HOST,
  ) {
    super(host === GOODREADS_HOST ? `throttled on ${path} (HTTP ${status})` : `throttled on ${host}${path} (HTTP ${status})`);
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
  /** `proxyUrl`, when a source has one, carries only that request (an agent pooled per proxy, never a global one). */
  fetch: (url: string, init: RequestInit, proxyUrl?: string) => Promise<Response>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export const defaultFetchDeps: DiscoverFetchDeps = {
  fetch: (url, init, proxyUrl) => (proxyUrl ? safeFetch(url, init, { profile: { proxyUrl }, allowPrivate: true }) : fetchWithThrottle(url, init)),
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
  return isWafChallenge(200, body) || /captcha|cf-chl|challenge-platform|<title>Just a moment/i.test(body);
}

const GOODREADS_HOST = new URL(GOODREADS_ORIGIN.base).hostname;
const MAX_REDIRECTS = 5;

function hostOf(origin: DiscoverOrigin): string {
  return new URL(origin.base).hostname;
}

/** A challenge or throttle from a site other than Goodreads: only that source stops. */
export function isOtherSiteStop(err: unknown): err is DiscoverChallengeError | DiscoverThrottledError {
  return (err instanceof DiscoverChallengeError || err instanceof DiscoverThrottledError) && err.host !== GOODREADS_HOST;
}

/** A refusal a site uses for bots (403, 202), or any other failed answer carrying a challenge. */
export function isChallenge(status: number, body: string): boolean {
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

  /** The proxy each host's requests go through, from the sources settings; a host with none goes direct. */
  private proxies: ReadonlyMap<string, string> = new Map();

  through(proxies: ReadonlyMap<string, string>): this {
    this.proxies = proxies;
    return this;
  }

  /**
   * The page body, or null for a page that does not exist (404). Throws on a challenge, the cap, a
   * throttle that outlasts the retries, or any other failure. A retry waits at least what Retry-After asks.
   */
  async page(path: string, origin: DiscoverOrigin = GOODREADS_ORIGIN): Promise<string | null> {
    for (let attempt = 0; ; attempt += 1) {
      const { status, body, retryAfterSeconds } = await this.send(path, origin);
      if (status === 404) return null;
      if (isChallenge(status, body)) throw new DiscoverChallengeError(path, hostOf(origin));
      if (status >= 200 && status < 300) return body;
      if (!isRetryable(status)) throw new Error(`HTTP ${status} on ${path}`);
      const wait = Math.max(this.limits.retryWaitsMs[attempt] ?? 0, (retryAfterSeconds ?? 0) * 1000);
      if (attempt >= this.limits.retryWaitsMs.length || wait > this.limits.maxRetryAfterMs)
        throw new DiscoverThrottledError(path, status, hostOf(origin));
      await this.deps.sleep(wait);
    }
  }

  /**
   * Goodreads requests take their turn in the app-wide Goodreads pace, and stop while it is paused. Any other
   * site is only spaced within this session: a Goodreads pause never holds back Apple, Google, Paris or the rest.
   */
  private send(path: string, origin: DiscoverOrigin): Promise<Answer> {
    if (this.sent >= this.limits.maxRequestsPerRun) return Promise.reject(new DiscoverRequestCapError(this.limits.maxRequestsPerRun));
    if (hostOf(origin) === GOODREADS_HOST) return this.pace.spaced(this.limits.spacingMs, this.deps, () => this.sendNow(path, origin));
    return this.spacedHere(() => this.sendNow(path, origin));
  }

  private lastOwnAt: number | null = null;

  private async spacedHere<T>(work: () => Promise<T>): Promise<T> {
    if (this.lastOwnAt !== null) {
      const wait = this.lastOwnAt + this.limits.spacingMs - this.deps.now();
      if (wait > 0) await this.deps.sleep(wait);
    }
    this.lastOwnAt = this.deps.now();
    try {
      return await work();
    } finally {
      this.lastOwnAt = this.deps.now();
    }
  }

  private async sendNow(path: string, origin: DiscoverOrigin): Promise<Answer> {
    this.sent += 1;
    try {
      const res = await this.followWithin(`${origin.base}${path}`, origin);
      return {
        status: res.status,
        body: origin.encoding
          ? new TextDecoder(origin.encoding).decode(await readBoundedBytes(res, this.limits.maxPageBytes))
          : await readBoundedText(res, this.limits.maxPageBytes),
        retryAfterSeconds: parseRetryAfterSeconds(res.headers.get('retry-after')),
      };
    } catch (err) {
      if (err instanceof ProviderThrottleError) return { status: 429, body: '', retryAfterSeconds: err.retryAfterSeconds };
      throw err;
    }
  }

  /**
   * Follows redirects one hop at a time, checking each hop's host before anything is sent to it, so the headers a
   * source needs (an API key among them) never reach a host outside the source's own list.
   */
  private async followWithin(start: string, origin: DiscoverOrigin): Promise<Response> {
    const init: RequestInit = {
      headers: { ...DISCOVER_HEADERS, ...(origin.acceptLanguage ? { 'accept-language': origin.acceptLanguage } : {}), ...origin.headers },
      redirect: 'manual',
      signal: AbortSignal.timeout(this.limits.timeoutMs),
    };
    let url = start;
    for (let hop = 0; ; hop += 1) {
      const res = await this.deps.fetch(url, init, this.proxies.get(hostOf(origin)));
      const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (!location) return res;
      void res.body?.cancel().catch(() => undefined);
      const next = new URL(location, url);
      if (!origin.hosts.includes(next.hostname) || next.protocol !== 'https:' || next.port !== '') {
        throw new Error(`redirected off ${hostOf(origin)} to ${next.protocol}//${next.host}`);
      }
      if (hop >= MAX_REDIRECTS) throw new Error(`too many redirects from ${hostOf(origin)}`);
      this.sent += 1;
      url = next.href;
    }
  }
}

/** Goodreads paused, or refused this run: only the Goodreads steps stop, every other source goes on. */
export function isGoodreadsStop(err: unknown): err is DiscoverChallengeError | DiscoverThrottledError | DiscoverPausedError {
  return (
    err instanceof DiscoverPausedError ||
    ((err instanceof DiscoverChallengeError || err instanceof DiscoverThrottledError) && err.host === GOODREADS_HOST)
  );
}

/** Ends the whole pass (the feeds not reached keep yesterday's rows), or only the book checks when met there. */
export function isStop(err: unknown): err is DiscoverChallengeError | DiscoverRequestCapError | DiscoverThrottledError | DiscoverPausedError {
  return (
    err instanceof DiscoverChallengeError ||
    err instanceof DiscoverRequestCapError ||
    err instanceof DiscoverThrottledError ||
    err instanceof DiscoverPausedError
  );
}
