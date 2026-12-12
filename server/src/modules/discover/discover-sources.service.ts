import { BadRequestException, Injectable } from '@nestjs/common';
import type { DiscoverRefreshStatus } from '@bookorbit/types';
import { DISCOVER_SOURCE_KEYS, type DiscoverSourceKey, type DiscoverSourceSettings, type DiscoverSourceStatus } from '@bookorbit/types';

import { DiscoverPageCache } from './discover-page-cache';
import { DiscoverFrenchRepository } from './discover-french.repository';
import { sourceStop } from './discover-source-stops';
import { AVAILABLE_SOURCES, SLOW_SOURCE_KEYS, SOURCE_REQUESTS, sourceOf } from './discover-sources';
import { DiscoverSourcesRepository } from './discover-sources.repository';
import { DiscoverRefreshService } from './discover-refresh.service';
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
  async refreshSource(key: string): Promise<DiscoverRefreshStatus> {
    if (!KNOWN.has(key) || !AVAILABLE_SOURCES.has(key as DiscoverSourceKey)) throw new BadRequestException(`unknown source ${key}`);
    const settings = await this.sources.settings();
    if (settings.disabled.includes(key as DiscoverSourceKey)) throw new BadRequestException(`${key} is turned off: turn it on first`);
    if (key === 'google-books' && !(await this.sources.googleBooksKey())) throw new BadRequestException('google-books needs an API key first');
    return this.refresh.start(true, key as DiscoverSourceKey);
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
      };
    });
  }

  /** Every source once in `order`, and `disabled` naming known sources; anything else is refused. */
  async save(body: { order?: unknown; disabled?: unknown; googleBooksKey?: unknown }): Promise<DiscoverSourceStatus[]> {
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
    const settings: DiscoverSourceSettings = { order: keys(body.order, 'order', true), disabled: keys(body.disabled, 'disabled', false) };
    if (body.googleBooksKey !== undefined) {
      if (typeof body.googleBooksKey !== 'string' || body.googleBooksKey.length > 200)
        throw new BadRequestException('googleBooksKey must be a key of at most 200 characters');
      await this.sources.saveGoogleBooksKey(body.googleBooksKey);
    }
    await this.sources.save(settings);
    this.cache.clear();
    return this.status();
  }
}
