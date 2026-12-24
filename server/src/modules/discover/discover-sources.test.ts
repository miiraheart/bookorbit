import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { DISCOVER_SHELF_KEYS, DISCOVER_SOURCE_KEYS } from '@bookorbit/types';

import { discoverEntry } from './discover.fixtures';
import { GOOGLE_BOOKS_LIMITS } from './discover-google-books.config';
import { DiscoverPageCache } from './discover-page-cache';
import { setup } from './discover-refresh.test-helpers';
import { EMPTY_HISTORY } from './discover-rankings';
import type { ShelfInput } from './discover-shelf-input';
import { buildShelves } from './discover-shelves';
import { defaultShelfOrder, normalizeSources, sourceOf, sourceRules } from './discover-sources';
import type { DiscoverSourcesRepository } from './discover-sources.repository';
import type { DiscoverFrenchRepository } from './discover-french.repository';
import { DiscoverSourcesService } from './discover-sources.service';
import type { DiscoverRefreshService } from './discover-refresh.service';
import { buildTaste } from './discover-taste';
import type { DiscoverRepository } from './discover.repository';

describe('Discover sources', () => {
  it('knows the source of every feed', () => {
    expect(
      [
        'gr:chart:fr:week',
        'gr:new:fantasy',
        'gr:list:12',
        'gr:choice:2026:fantasy',
        'wp:award:utopiales',
        'ap:chart:fr:all',
        'ns:new:fr',
        'la:top:all',
        'pa:reserved',
      ].map(sourceOf),
    ).toEqual([
      'goodreads-charts',
      'goodreads-genres',
      'goodreads-lists',
      'goodreads-prizes',
      'wikipedia-prizes',
      'apple-fr',
      'noosfere',
      'livraddict',
      'paris',
    ]);
  });

  it('makes stored settings whole, and orders the shelves by their first source for a user who never reordered them', () => {
    expect(normalizeSources(null).disabled).toEqual(['noosfere', 'livraddict']);
    expect(normalizeSources({ order: ['paris', 'nope', 'paris'], disabled: ['apple-fr', 'x'] })).toEqual({
      order: ['paris', ...DISCOVER_SOURCE_KEYS.filter((key) => key !== 'paris')],
      disabled: ['apple-fr'],
    });
    const order = defaultShelfOrder(normalizeSources({ order: ['paris', 'goodreads-prizes'] }));
    expect(order.slice(0, 3)).toEqual(['paris-reads', 'award-winners', 'award-nominees']);
    expect(order.indexOf('for-you')).toBe(DISCOVER_SHELF_KEYS.indexOf('for-you'));
    expect(new Set(order).size).toBe(DISCOVER_SHELF_KEYS.length);
  });

  it('does not read a source an admin turned off', async () => {
    const { service, paths } = setup({ sources: { disabled: ['apple-fr'] } });
    await service.run(false);
    expect(paths.some((path) => path.includes('itunes.apple.com'))).toBe(false);
    expect(paths.some((path) => path.startsWith('/book/most_read'))).toBe(true);
  });

  it('lists a higher-priority source first inside a shelf that merges sources', () => {
    const won = { awardYear: 2025, awardRole: 'winner' as const };
    const entries = [
      discoverEntry({ id: 1 }, { feedKey: 'gr:award:hugo', shelf: 'award', tab: 'science-fiction', rank: 1, awardName: 'Hugo', ...won }),
      discoverEntry({ id: 2 }, { feedKey: 'wp:award:utopiales', shelf: 'award', tab: 'science-fiction', rank: 1, awardName: 'Utopiales', ...won }),
    ];
    const input: ShelfInput = {
      tab: 'science-fiction',
      lang: 'all',
      today: '2026-12-11',
      topTabs: [],
      entries,
      items: new Map(entries.map((entry) => [entry.item.id, entry.item])),
      history: EMPTY_HISTORY,
      lists: [],
      taste: buildTaste(null, [], new Map()),
    };
    const winners = (rank?: ShelfInput['sourceRank']) =>
      buildShelves({ ...input, sourceRank: rank })
        .find((shelf) => shelf.key === 'award-winners')!
        .picks.map((p) => p.item.id);
    expect(winners(sourceRules(normalizeSources(null)).rank)).toEqual([1, 2]);
    expect(winners(sourceRules(normalizeSources({ order: ['wikipedia-prizes'] })).rank)).toEqual([2, 1]);
  });

  it('saves a whole order and known sources only, and tells how each fared', async () => {
    const save = vi.fn(() => Promise.resolve());
    const saveKey = vi.fn(() => Promise.resolve());
    const sources = {
      settings: () => Promise.resolve(normalizeSources({ disabled: ['paris'] })),
      save,
      googleBooksKey: () => Promise.resolve(null),
      saveGoogleBooksKey: saveKey,
    } as unknown as DiscoverSourcesRepository;
    const repo = {
      listFeeds: () =>
        Promise.resolve([
          {
            feedKey: 'ap:chart:fr:all',
            lastSuccessAt: new Date('2026-12-11T03:31:00Z'),
            lastAttemptAt: new Date('2026-12-11T03:31:00Z'),
            lastError: null,
            itemCount: 15,
          },
          {
            feedKey: 'ap:chart:fr:horror',
            lastSuccessAt: null,
            lastAttemptAt: new Date('2026-12-11T03:32:00Z'),
            lastError: 'HTTP 503',
            itemCount: 0,
          },
        ]),
    } as unknown as DiscoverRepository;
    const stopsCache = {
      sources: (keys: readonly string[]) =>
        Promise.resolve(
          new Map(
            keys
              .filter((key) => key === 'stop:noosfere')
              .map((key) => [key, { until: '2099-01-01T00:00:00.000Z', reason: 'bot challenge on www.noosfere.org' }]),
          ),
        ),
    } as unknown as DiscoverFrenchRepository;
    const refresh = { start: vi.fn(() => ({ running: true })) } as unknown as DiscoverRefreshService;
    const service = new DiscoverSourcesService(sources, repo, new DiscoverPageCache(), stopsCache, refresh);
    const status = await service.status();
    expect(status.find((source) => source.key === 'apple-fr')).toMatchObject({
      enabled: true,
      priority: 6,
      items: 15,
      feeds: 2,
      lastError: 'HTTP 503',
      lastSuccessAt: '2026-12-11T03:31:00.000Z',
      requestsPerNight: 10,
      available: true,
    });
    expect(status.find((source) => source.key === 'paris')).toMatchObject({ enabled: false });
    expect(status.find((source) => source.key === 'hardcover')).toMatchObject({ available: false });
    expect(status.find((source) => source.key === 'noosfere')).toMatchObject({
      slow: true,
      stoppedUntil: '2099-01-01T00:00:00.000Z',
      stopReason: 'bot challenge on www.noosfere.org',
    });
    expect(status.find((source) => source.key === 'apple-fr')).toMatchObject({ slow: false, stoppedUntil: null, needsKey: false });
    expect(status.find((source) => source.key === 'google-books')).toMatchObject({
      needsKey: true,
      requestsPerNight: GOOGLE_BOOKS_LIMITS.queriesPerNight,
    });
    expect(JSON.stringify(status)).not.toContain('googleBooksKey');
    await expect(service.save({ order: ['paris'], disabled: [] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.save({ order: [...DISCOVER_SOURCE_KEYS], disabled: ['bogus'] })).rejects.toBeInstanceOf(BadRequestException);
    await service.save({ order: [...DISCOVER_SOURCE_KEYS].reverse(), disabled: ['noosfere'] });
    expect(save).toHaveBeenCalledWith({ order: [...DISCOVER_SOURCE_KEYS].reverse(), disabled: ['noosfere'] });
    expect(saveKey).not.toHaveBeenCalled();
    await service.save({ order: [...DISCOVER_SOURCE_KEYS], disabled: [], googleBooksKey: 'AIza-test' });
    expect(saveKey).toHaveBeenCalledWith('AIza-test');
    expect(await service.refreshSource('apple-fr')).toEqual({ running: true });
    expect(refresh.start).toHaveBeenCalledWith(true, null, 'apple-fr');
    for (const refused of ['bogus', 'hardcover', 'paris', 'google-books'])
      await expect(service.refreshSource(refused)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.refreshSource('noosfere')).rejects.toThrow(
      new ConflictException('noosfere is paused until 2099-01-01T00:00:00.000Z: bot challenge on www.noosfere.org'),
    );
    expect(refresh.start).toHaveBeenCalledTimes(1);
  });

  function sourcesService(stored: Record<string, unknown> = {}) {
    let settings = normalizeSources(stored);
    const sources = {
      settings: () => Promise.resolve(settings),
      save: vi.fn((next: typeof settings) => {
        settings = next;
        return Promise.resolve();
      }),
      googleBooksKey: () => Promise.resolve('AIza-key'),
    } as unknown as DiscoverSourcesRepository;
    const repo = { listFeeds: () => Promise.resolve([]) } as unknown as DiscoverRepository;
    const stops = { sources: () => Promise.resolve(new Map()) } as unknown as DiscoverFrenchRepository;
    const service = new DiscoverSourcesService(sources, repo, new DiscoverPageCache(), stops, {} as DiscoverRefreshService);
    service.checkProxy = (url) => Promise.resolve(url.includes('public') ? "must be on BookOrbit's own networks" : null);
    return { service, sources, current: () => settings };
  }

  it("sets a source's proxy, keeps it on saves that leave it out, removes it with an empty address, and shows no password", async () => {
    const { service, current } = sourcesService();
    const order = [...DISCOVER_SOURCE_KEYS];
    const status = await service.save({ order, disabled: [], proxies: { livraddict: 'http://user:pw@gluetun:8888' } });
    expect(status.find((source) => source.key === 'livraddict')).toMatchObject({ proxyable: true, proxy: 'http://user:***@gluetun:8888' });
    expect(status.find((source) => source.key === 'goodreads-charts')).toMatchObject({ proxyable: false, proxy: null });
    expect(JSON.stringify(status)).not.toContain(':pw@');
    await service.save({ order, disabled: [] });
    expect(current().proxies).toEqual({ livraddict: 'http://user:pw@gluetun:8888' });
    await expect(service.save({ order, disabled: [], proxies: { livraddict: 'http://public.example:80' } })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.save({ order, disabled: [], proxies: { 'goodreads-charts': 'http://gluetun:8888' } })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await service.save({ order, disabled: [], proxies: { livraddict: '' } });
    expect(current().proxies).toBeUndefined();
  });

  it('tests a source with one request through its proxy, saying the status and whether a challenge came back', async () => {
    const { service } = sourcesService({ proxies: { livraddict: 'http://gluetun:8888' } });
    const asked: [string, string | undefined][] = [];
    service.fetchDeps = {
      now: () => 0,
      sleep: () => Promise.resolve(),
      fetch: (url, _init, proxy) => {
        asked.push([url, proxy]);
        const challenged = url.includes('noosfere');
        return Promise.resolve(
          new Response(challenged ? '<html><title>Just a moment...</title><div id="challenge-form"></div></html>' : '<html>top</html>', {
            status: challenged ? 403 : 200,
          }),
        );
      },
    };
    expect(await service.test('livraddict')).toMatchObject({ status: 200, challenge: false, viaProxy: true, error: null });
    expect(asked[0]).toEqual(['https://www.livraddict.com/biblio/toplivres.php?g=Fantasy', 'http://gluetun:8888']);
    expect(await service.test('noosfere')).toMatchObject({ status: 403, challenge: true, viaProxy: false });
    expect(await service.test('goodreads-charts')).toMatchObject({ status: 200, viaProxy: false });
    expect(asked[2][0]).toBe('https://www.goodreads.com/book/most_read');
    await expect(service.test('hardcover')).rejects.toBeInstanceOf(BadRequestException);
  });
});
