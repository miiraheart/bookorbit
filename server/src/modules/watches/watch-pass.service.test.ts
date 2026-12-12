import { ConflictException } from '@nestjs/common';

import { finishedOnePerSeries } from './series-nudges.service';
import { WatchAlertsService } from './watch-alerts';
import { WatchDownloadService } from './watch-download.service';
import { WatchPassService } from './watch-pass.service';
import { WatchUpgradeService } from './watch-upgrade.service';

const NOW = new Date('2026-12-11T12:00:00Z');
const USER = { id: 7 } as never;

function watchRow(fields: Record<string, unknown> = {}) {
  return {
    id: 1,
    userId: 7,
    kind: 'book',
    parentId: 9,
    seriesId: 5,
    volumeId: 50,
    authorName: 'Pierce Brown',
    title: 'Red God',
    formats: ['ebook'],
    scope: 'alerts',
    includeMissing: false,
    alertBelowWish: false,
    language: 'en',
    cutoffTiers: {},
    stoppedAt: null,
    ...fields,
  };
}

function trackRow(fields: Record<string, unknown> = {}) {
  return {
    id: 11,
    watchId: 1,
    mediaKind: 'ebook',
    state: 'released',
    cutoffTier: 0,
    releaseDate: '2026-12-01',
    requestId: null,
    nextSearchAt: NOW,
    upgradeFromBookId: null,
    patienceSteps: 0,
    ...fields,
  };
}

function copy(bookId: number, format: string) {
  return { bookId, mediaKind: 'ebook', formats: [format], bitrateKbps: null, narrators: [], publisher: null, language: 'en', title: 'Red God' };
}

function setup(
  options: {
    releases?: { tier: number | null; score: number }[];
    events?: number;
    volumeBooks?: number[];
    shelf?: ReturnType<typeof copy>[];
    ownedChip?: number;
  } = {},
) {
  const events = new Set<string>();
  const tracks: Record<string, unknown>[] = [];
  const repository = {
    activeSeriesFollows: vi.fn(() => Promise.resolve([])),
    liveBookWatches: vi.fn(() => Promise.resolve([] as unknown[])),
    dueForSearch: vi.fn(() => Promise.resolve([{ watch: watchRow(), track: trackRow() }])),
    countAllEvents: vi.fn(() => Promise.resolve(options.events ?? 0)),
    countEvents: vi.fn(() => Promise.resolve(1)),
    updateTrack: vi.fn((id: number, patch: Record<string, unknown>) => {
      tracks.push({ id, ...patch });
      return Promise.resolve();
    }),
    recordEvent: vi.fn((event: { dedupeKey: string }) => {
      const fresh = !events.has(event.dedupeKey);
      events.add(event.dedupeKey);
      return Promise.resolve(fresh);
    }),
    forgetEvent: vi.fn((key: string) => {
      events.delete(key);
      return Promise.resolve();
    }),
    seeRelease: vi.fn(() => Promise.resolve(true)),
    requestStatuses: vi.fn(() => Promise.resolve(new Map())),
  };
  const catalogRepository = {
    findVolume: vi.fn(() =>
      Promise.resolve({ id: 50, title: 'Red God', label: '7', position: 7, isbn13: '978', releaseDate: '2026-12-01', audioReleaseDate: null }),
    ),
    findSeries: vi.fn(() => Promise.resolve({ id: 5, name: 'Red Rising' })),
    findVolumeBookIds: vi.fn(() => Promise.resolve(options.volumeBooks ?? [])),
    seriesDue: vi.fn(() => Promise.resolve([])),
    findVolumesOfSeries: vi.fn(() => Promise.resolve([])),
  };
  const search = {
    search: vi.fn(() =>
      Promise.resolve({
        releases: (options.releases ?? [{ tier: 0, score: 90 }]).map((release, index) => ({
          indexerId: 1,
          guid: `g${index}`,
          title: `Release ${index}`,
          ...release,
        })),
      }),
    ),
  };
  const requests = { submit: vi.fn(() => Promise.resolve({ request: { id: 300 } })) };
  const automation = {
    get: vi.fn(() =>
      Promise.resolve({ profiles: { ebook: [{ conditions: { formats: ['epub'] } }, { conditions: {} }], audiobook: [] }, autoGrabMinScore: 80 }),
    ),
  };
  const upgradeStore = {
    shelfCopies: vi.fn((ids: number[]) => Promise.resolve((options.shelf ?? []).filter((entry) => ids.includes(entry.bookId)))),
    record: vi.fn(() => Promise.resolve(40)),
    setMoved: vi.fn(() => Promise.resolve()),
  };
  const statuses = {
    findByBookIds: vi.fn(() => Promise.resolve(new Map([[70, { status: 'reading', startedAt: '2026-11-01T00:00:00Z', finishedAt: null }]]))),
    updateManual: vi.fn(() => Promise.resolve()),
  };
  const links = { linkSameWork: vi.fn(() => Promise.resolve('linked')) };
  const upgrades = new WatchUpgradeService(
    upgradeStore as never,
    repository as never,
    { findActingUser: vi.fn(() => Promise.resolve(USER)) } as never,
    statuses as never,
    { resolvePairs: vi.fn(() => Promise.resolve([])) } as never,
    { pair: vi.fn() } as never,
    links as never,
    {} as never,
  );
  Object.assign(upgradeStore, { moveCollections: vi.fn(() => Promise.resolve(1)) });
  const volumes = options.ownedChip
    ? [{ id: 50, ebook: { state: 'owned', bookId: options.ownedChip }, audiobook: { state: 'missing', bookId: null } }]
    : [];
  const notifications = { notify: vi.fn(() => Promise.resolve()) };
  const alerts = new WatchAlertsService(repository as never, notifications as never);
  const catalog = { refreshMany: vi.fn(() => Promise.reject(new Error('throttled'))) };
  const service = new WatchPassService(
    repository as never,
    { syncSeries: vi.fn(() => Promise.resolve([])) } as never,
    { timeline: vi.fn(() => Promise.resolve({ name: 'Red Rising', volumes })) } as never,
    catalog as never,
    catalogRepository as never,
    { lookup: vi.fn(() => Promise.resolve(null)) } as never,
    alerts,
    { findActingUser: vi.fn(() => Promise.resolve(USER)) } as never,
    new WatchDownloadService(repository as never, catalogRepository as never, requests as never, upgrades),
    search as never,
    automation as never,
    upgrades,
    { syncAll: vi.fn(() => Promise.resolve()) } as never,
  );
  service.now = () => NOW;
  return { service, repository, search, requests, notifications, catalog, catalogRepository, tracks, events, upgradeStore, statuses, links };
}

describe('WatchPassService, hourly', () => {
  it('searches with the follow author, finds the wish and alerts once', async () => {
    const { service, search, notifications, tracks } = setup();
    await service.sourcePass();
    expect(search.search).toHaveBeenCalledWith(
      expect.objectContaining({ id: -11, title: 'Red God', authors: ['Pierce Brown'], seriesName: 'Red Rising', seriesIndex: 7 }),
      { refresh: true },
    );
    expect(tracks).toContainEqual({ id: 11, state: 'found_wish' });
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'watch_available', actionUrl: '/series/5', scope: { kind: 'user', userId: 7 } }),
    );

    await service.sourcePass();
    expect(notifications.notify).toHaveBeenCalledTimes(1);
  });

  it('keeps quiet about a release below the wish unless the follow asked', async () => {
    const quiet = setup({ releases: [{ tier: 1, score: 90 }] });
    await quiet.service.sourcePass();
    expect(quiet.tracks).toContainEqual({ id: 11, state: 'found_below_wish' });
    expect(quiet.notifications.notify).not.toHaveBeenCalled();

    const told = setup({ releases: [{ tier: 1, score: 90 }] });
    told.repository.dueForSearch.mockResolvedValue([{ watch: watchRow({ alertBelowWish: true }), track: trackRow() }]);
    await told.service.sourcePass();
    expect(told.notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'watch_below_wish' }));
  });

  it('downloads for a download follow only once a wish release is at a source, beside the owned format', async () => {
    const none = setup({ releases: [] });
    none.repository.dueForSearch.mockResolvedValue([{ watch: watchRow({ scope: 'download' }), track: trackRow() }]);
    await none.service.sourcePass();
    expect(none.requests.submit).not.toHaveBeenCalled();

    const found = setup({ volumeBooks: [77] });
    found.repository.dueForSearch.mockResolvedValue([{ watch: watchRow({ scope: 'download' }), track: trackRow() }]);
    await found.service.sourcePass();
    expect(found.requests.submit).toHaveBeenCalledWith(
      expect.objectContaining({ mediaKind: 'ebook', targetBookId: 77, fromBookPage: true, authors: ['Pierce Brown'] }),
      USER,
    );
    expect(found.requests.submit.mock.calls[0]![0]).not.toHaveProperty('requestAnyway');
    expect(found.tracks).toContainEqual({ id: 11, state: 'requested', requestId: 300 });
  });

  it('tries a refused download again on a later pass', async () => {
    const { service, repository, requests, events } = setup();
    repository.dueForSearch.mockResolvedValue([{ watch: watchRow({ scope: 'download' }), track: trackRow() }]);
    requests.submit.mockRejectedValueOnce(new ConflictException({ errorCode: 'SUBMIT_POSSIBLY_OWNED' }));
    await service.sourcePass();
    expect(events.has('download:11')).toBe(false);
    await service.sourcePass();
    expect(requests.submit).toHaveBeenCalledTimes(2);
  });

  it('stops searching once the day budget is spent', async () => {
    const { service, search } = setup({ events: 120 });
    await service.sourcePass();
    expect(search.search).not.toHaveBeenCalled();
  });
});

describe('WatchPassService, daily', () => {
  it('runs follows and dates even when the catalogue refresh fails, and says "out" a day late once', async () => {
    const { service, repository, catalogRepository, notifications, tracks } = setup();
    catalogRepository.seriesDue.mockResolvedValue([{ id: 5, isCompleted: false, catalogCheckedAt: null }] as never);
    catalogRepository.findVolume.mockResolvedValue({
      id: 50,
      title: 'Red God',
      label: '7',
      position: 7,
      isbn13: null,
      releaseDate: '2026-12-10',
      audioReleaseDate: null,
    });
    repository.liveBookWatches.mockResolvedValue([
      { watch: watchRow({ seriesId: null }), track: trackRow({ state: 'dated', releaseDate: '2026-12-10' }) },
    ]);
    await service.metadataPass();
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'watch_out_today' }));
    expect(tracks).toContainEqual(expect.objectContaining({ id: 11, state: 'released', releaseDate: '2026-12-10' }));
  });

  it('alerts when a date is set or moves, not when it stays', async () => {
    const { service, repository, catalogRepository, notifications } = setup();
    catalogRepository.findVolume.mockResolvedValue({
      id: 50,
      title: 'Red God',
      label: '7',
      position: 7,
      isbn13: null,
      releaseDate: '2027-04-01',
      audioReleaseDate: null,
    });
    repository.liveBookWatches.mockResolvedValue([
      { watch: watchRow({ seriesId: null }), track: trackRow({ state: 'dated', releaseDate: '2027-03-01' }) },
    ]);
    await service.metadataPass();
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'watch_date_changed' }));
    notifications.notify.mockClear();
    repository.liveBookWatches.mockResolvedValue([
      { watch: watchRow({ seriesId: null }), track: trackRow({ state: 'dated', releaseDate: '2027-04-01' }) },
    ]);
    await service.metadataPass();
    expect(notifications.notify).not.toHaveBeenCalled();
  });
});

describe('alerts and prompts', () => {
  it('groups a pass into one notification per series and kind', async () => {
    const repository = { recordEvent: vi.fn(() => Promise.resolve(true)) };
    const notifications = { notify: vi.fn(() => Promise.resolve()) };
    const alerts = new WatchAlertsService(repository as never, notifications as never);
    const { AlertBatch } = await import('./watch-alerts');
    const batch = new AlertBatch();
    for (const key of ['a', 'b']) {
      batch.add({
        userId: 7,
        group: 'series:5',
        type: 'watch_new_book' as never,
        line: key,
        dedupeKey: key,
        watchId: 1,
        trackId: null,
        actionUrl: '/series/5',
        title: (count) => `${count} new`,
      });
    }
    expect(await alerts.flush(batch)).toBe(2);
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ title: '2 new', message: 'a\nb' }));
  });

  it('asks once per series for the book finished last, and never for a bulk change', () => {
    const rows = [
      { userId: 7, seriesId: 1, bookId: 10 },
      { userId: 7, seriesId: 1, bookId: 11 },
      { userId: 7, seriesId: 2, bookId: 20 },
      { userId: 7, seriesId: 2, bookId: 21 },
      { userId: 7, seriesId: 2, bookId: 22 },
    ];
    expect(finishedOnePerSeries(rows)).toEqual([{ userId: 7, seriesId: 1, bookId: 11 }]);
  });
});

describe('WatchPassService, upgrades and patience', () => {
  it('keeps looking for a copy on the shelf below the wish', async () => {
    const { service, repository, tracks } = setup({ ownedChip: 70, shelf: [copy(70, 'pdf')] });
    repository.liveBookWatches.mockResolvedValue([{ watch: watchRow(), track: trackRow({ state: 'released' }) }]);
    await service.metadataPass();
    expect(tracks).toContainEqual(expect.objectContaining({ id: 11, state: 'owned_below', satisfiedBookId: 70, upgradeFromBookId: 70 }));
  });

  it('calls a copy at the wish owned', async () => {
    const { service, repository, tracks } = setup({ ownedChip: 71, shelf: [copy(71, 'epub')] });
    repository.liveBookWatches.mockResolvedValue([{ watch: watchRow(), track: trackRow({ state: 'released' }) }]);
    await service.metadataPass();
    expect(tracks).toContainEqual(expect.objectContaining({ id: 11, state: 'owned', satisfiedBookId: 71, upgradeFromBookId: null }));
  });

  it('alerts on a better edition at a source and never requests it on its own', async () => {
    const { service, repository, requests, notifications } = setup({ shelf: [copy(70, 'pdf')], releases: [{ tier: 0, score: 90 }] });
    repository.dueForSearch.mockResolvedValue([
      { watch: watchRow({ scope: 'download' }), track: trackRow({ state: 'owned_below', upgradeFromBookId: 70 }) },
    ]);
    await service.sourcePass();
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'watch_upgrade_available' }));
    expect(requests.submit).not.toHaveBeenCalled();
  });

  it('moves her status and collections to a better copy that landed, and asks before removing the old one', async () => {
    const { service, repository, catalogRepository, notifications, tracks, upgradeStore, statuses, links } = setup({
      ownedChip: 70,
      volumeBooks: [70, 71],
      shelf: [copy(70, 'pdf'), copy(71, 'epub')],
    });
    repository.liveBookWatches.mockResolvedValue([{ watch: watchRow(), track: trackRow({ state: 'owned_below', upgradeFromBookId: 70 }) }]);
    await service.metadataPass();
    expect(catalogRepository.findVolumeBookIds).toHaveBeenCalledWith(50);
    expect(upgradeStore.record).toHaveBeenCalledWith(7, 11, 70, 71);
    expect(links.linkSameWork).toHaveBeenCalledWith(70, 71, 7);
    expect(statuses.updateManual).toHaveBeenCalledWith(7, 71, expect.objectContaining({ status: 'reading' }));
    expect(upgradeStore.setMoved).toHaveBeenCalledWith(40, ['link', 'status', 'collections']);
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'watch_upgrade_landed', actionUrl: '/my-series' }));
    expect(tracks).toContainEqual(expect.objectContaining({ id: 11, state: 'owned', satisfiedBookId: 71 }));
  });

  it('accepts the next tier down once patience runs out, and looks again', async () => {
    const { service, repository, catalogRepository, notifications, tracks } = setup();
    catalogRepository.findVolume.mockResolvedValue({
      id: 50,
      title: 'Red God',
      label: '7',
      position: 7,
      isbn13: null,
      releaseDate: '2026-10-01',
      audioReleaseDate: null,
    });
    repository.liveBookWatches.mockResolvedValue([
      { watch: watchRow({ patienceDays: 30 }), track: trackRow({ state: 'found_below_wish', releaseDate: '2026-10-01' }) },
    ]);
    await service.metadataPass();
    expect(tracks).toContainEqual({ id: 11, cutoffTier: 1, patienceSteps: 1, nextSearchAt: NOW });
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'watch_patience' }));
  });
});
