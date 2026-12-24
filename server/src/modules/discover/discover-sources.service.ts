import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import type { DiscoverRefreshStatus, DiscoverSourceTest } from '@bookorbit/types';
import { DISCOVER_SOURCE_KEYS, type DiscoverSourceKey, type DiscoverSourceSettings, type DiscoverSourceStatus } from '@bookorbit/types';

import { DiscoverPageCache } from './discover-page-cache';
import { DiscoverFrenchRepository } from './discover-french.repository';
import { sourceStop } from './discover-source-stops';
import { AVAILABLE_SOURCES, SLOW_SOURCE_KEYS, SOURCE_REQUESTS, sourceOf } from './discover-sources';
import { DiscoverSourcesRepository } from './discover-sources.repository';
import { readBoundedText } from '../../common/utils/bounded-response';
import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { DISCOVER_HEADERS, DISCOVER_POLITENESS, GOODREADS_ORIGIN } from './discover.config';
import { defaultFetchDeps, hasChallengeMarkers, isChallenge, type DiscoverFetchDeps } from './discover-fetcher';
import { DiscoverRefreshService } from './discover-refresh.service';
import { canProxy, maskProxy, proxyProblem, PROXY_SOURCES } from './discover-source-proxy';

/** The page a Goodreads source's "Test" asks for: the most read chart, which every pass reads. */
const GOODREADS_PROBE = '/book/most_read';
const PROBE_TIMEOUT_MS = 20_000;
import { DiscoverRepository } from './discover.repository';

const KNOWN = new Set<string>(DISCOVER_SOURCE_KEYS);

/** The admin's view of Discover's sources: on or off, their order, and how each fared lately. */
@Injectable()
export class DiscoverSourcesService {
  constructor(
    private readonly sources: DiscoverSourcesRepository,
    private readonly repo: DiscoverRepository,
    private readonly cache: DiscoverPageCache,
    private readonly stops: DiscoverFrenchRepository,
    private readonly refresh: DiscoverRefreshService,
  ) {}

  /** "Refresh this source": that source's feeds now, at its usual pace; it must be on and readable. */
  async refreshSource(key: string, requestedBy: number | null = null): Promise<DiscoverRefreshStatus> {
    if (!KNOWN.has(key) || !AVAILABLE_SOURCES.has(key as DiscoverSourceKey)) throw new BadRequestException(`unknown source ${key}`);
    const settings = await this.sources.settings();
    if (settings.disabled.includes(key as DiscoverSourceKey)) throw new BadRequestException(`${key} is turned off: turn it on first`);
    if (key === 'google-books' && !(await this.sources.googleBooksKey())) throw new BadRequestException('google-books needs an API key first');
    // A site that stopped us (a challenge, a throttle) is left alone until its stop ends, even on request: say so instead of running nothing.
    const stop = await sourceStop(this.stops, key as DiscoverSourceKey, Date.now());
    if (stop) throw new ConflictException(`${key} is paused until ${stop.until}: ${stop.reason}`);
    return this.refresh.start(true, requestedBy, key as DiscoverSourceKey);
  }

  async status(): Promise<DiscoverSourceStatus[]> {
    const [settings, feeds, stops, googleKey] = await Promise.all([
      this.sources.settings(),
      this.repo.listFeeds(),
      Promise.all(DISCOVER_SOURCE_KEYS.map(async (key) => [key, await sourceStop(this.stops, key, Date.now())] as const)),
      this.sources.googleBooksKey(),
    ]);
    const stopped = new Map(stops);
    return settings.order.map((key, index) => {
      const own = feeds.filter((feed) => sourceOf(feed.feedKey) === key);
      const last = own.reduce<Date | null>(
        (best, feed) => (feed.lastSuccessAt && (!best || feed.lastSuccessAt > best) ? feed.lastSuccessAt : best),
        null,
      );
      const failing = own.filter((feed) => feed.lastError).sort((a, b) => (b.lastAttemptAt?.getTime() ?? 0) - (a.lastAttemptAt?.getTime() ?? 0))[0];
      return {
        key,
        enabled: !settings.disabled.includes(key),
        priority: index + 1,
        lastSuccessAt: last?.toISOString() ?? null,
        lastError: failing?.lastError ?? null,
        items: own.reduce((sum, feed) => sum + (feed.itemCount ?? 0), 0),
        feeds: own.length,
        requestsPerNight: SOURCE_REQUESTS[key],
        available: AVAILABLE_SOURCES.has(key),
        slow: SLOW_SOURCE_KEYS.has(key),
        stoppedUntil: stopped.get(key)?.until ?? null,
        stopReason: stopped.get(key)?.reason ?? null,
        needsKey: key === 'google-books' && googleKey === null,
        proxyable: canProxy(key),
        proxy: maskProxy(settings.proxies?.[key]),
      };
    });
  }

  /** Every source once in `order`, and `disabled` naming known sources; anything else is refused. */
  async save(body: { order?: unknown; disabled?: unknown; googleBooksKey?: unknown; proxies?: unknown }): Promise<DiscoverSourceStatus[]> {
    const keys = (value: unknown, field: string, whole: boolean): DiscoverSourceKey[] => {
      const ok =
        Array.isArray(value) &&
        value.every((key) => typeof key === 'string' && KNOWN.has(key)) &&
        new Set(value).size === value.length &&
        (!whole || value.length === DISCOVER_SOURCE_KEYS.length);
      if (!ok)
        throw new BadRequestException(
          whole ? `${field} must list every Discover source once` : `${field} must list known Discover sources, each once`,
        );
      return value as DiscoverSourceKey[];
    };
    const settings: DiscoverSourceSettings = {
      order: keys(body.order, 'order', true),
      disabled: keys(body.disabled, 'disabled', false),
      ...(await this.proxies(body.proxies)),
    };
    if (body.googleBooksKey !== undefined) {
      if (typeof body.googleBooksKey !== 'string' || body.googleBooksKey.length > 200)
        throw new BadRequestException('googleBooksKey must be a key of at most 200 characters');
      await this.sources.saveGoogleBooksKey(body.googleBooksKey);
    }
    await this.sources.save(settings);
    this.cache.clear();
    return this.status();
  }

  /**
   * The proxies a save keeps: left out, the stored ones stay; given, each source named is set ("" removes it),
   * after checking it is an http(s) proxy on BookOrbit's own networks.
   */
  private async proxies(value: unknown): Promise<Pick<DiscoverSourceSettings, 'proxies'>> {
    const stored = (await this.sources.settings()).proxies ?? {};
    if (value === undefined) return Object.keys(stored).length ? { proxies: stored } : {};
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      throw new BadRequestException('proxies must map sources to proxy addresses');
    const next: Partial<Record<DiscoverSourceKey, string>> = { ...stored };
    for (const [key, raw] of Object.entries(value)) {
      if (!KNOWN.has(key) || !canProxy(key as DiscoverSourceKey)) throw new BadRequestException(`${key} cannot have a proxy`);
      if (typeof raw !== 'string' || raw.length > 2048) throw new BadRequestException(`the proxy of ${key} must be an address`);
      const url = raw.trim();
      if (!url) {
        delete next[key as DiscoverSourceKey];
        continue;
      }
      const problem = await this.checkProxy(url);
      if (problem) throw new BadRequestException(`the proxy of ${key} ${problem}`);
      next[key as DiscoverSourceKey] = url;
    }
    return Object.keys(next).length ? { proxies: next } : {};
  }

  /** Swapped in tests, so no name is resolved. */
  checkProxy: (url: string) => Promise<string | null> = (url) => proxyProblem(url);
  fetchDeps: DiscoverFetchDeps = defaultFetchDeps;

  /**
   * "Test": one request to the source's own page through its configured path (its proxy, or direct), with what
   * came back. Nothing is stored and no stop is set; the answer is only shown.
   */
  async test(key: string): Promise<DiscoverSourceTest> {
    if (!KNOWN.has(key) || !AVAILABLE_SOURCES.has(key as DiscoverSourceKey)) throw new BadRequestException(`unknown source ${key}`);
    const source = key as DiscoverSourceKey;
    const [settings, googleKey] = await Promise.all([this.sources.settings(), this.sources.googleBooksKey()]);
    const proxied = PROXY_SOURCES[source];
    const origin = proxied ? proxied.origin(googleKey) : GOODREADS_ORIGIN;
    const path = proxied ? proxied.probe : GOODREADS_PROBE;
    const proxyUrl = settings.proxies?.[source];
    const started = Date.now();
    try {
      const res = await this.fetchDeps.fetch(
        `${origin.base}${path}`,
        {
          headers: { ...DISCOVER_HEADERS, ...(origin.acceptLanguage ? { 'accept-language': origin.acceptLanguage } : {}), ...origin.headers },
          redirect: 'follow',
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        },
        proxyUrl,
      );
      const body = await readBoundedText(res, DISCOVER_POLITENESS.maxPageBytes).catch(() => '');
      const challenge = isChallenge(res.status, body) || (res.ok && hasChallengeMarkers(body) && body.length < 20_000);
      return { status: res.status, challenge, viaProxy: Boolean(proxyUrl), ms: Date.now() - started, error: null };
    } catch (err) {
      const status = err instanceof ProviderThrottleError ? 429 : null;
      const error = status ? null : err instanceof Error ? err.message.slice(0, 200) : 'request failed';
      return { status, challenge: false, viaProxy: Boolean(proxyUrl), ms: Date.now() - started, error };
    }
  }
}
