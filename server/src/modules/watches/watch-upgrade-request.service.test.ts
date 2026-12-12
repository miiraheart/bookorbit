import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import { WatchUpgradeRequestService } from './watch-upgrade-request.service';

const USER = { id: 7 } as never;
const OFFER = { trackId: 11, watchId: 1, title: 'Red God', mediaKind: 'audiobook', bookId: 70, releaseTitle: 'Red God [GraphicAudio]', seriesId: 5 };

function setup() {
  const events = new Set<string>();
  const repository = {
    find: vi.fn(() =>
      Promise.resolve({ id: 1, userId: 7, volumeId: 50, seriesId: 5, title: 'Red God', authorName: 'Pierce Brown', isbn13: null, language: 'en' }),
    ),
    recordEvent: vi.fn((event: { dedupeKey: string }) => {
      const fresh = !events.has(event.dedupeKey);
      events.add(event.dedupeKey);
      return Promise.resolve(fresh);
    }),
    forgetEvent: vi.fn((key: string) => {
      events.delete(key);
      return Promise.resolve();
    }),
    updateTrack: vi.fn(() => Promise.resolve()),
  };
  const upgrades = { offers: vi.fn(() => Promise.resolve([OFFER])) };
  const catalog = {
    findVolume: vi.fn(() => Promise.resolve({ id: 50, title: 'Red God', position: 7, isbn13: '9780000000001' })),
    findSeries: vi.fn(() => Promise.resolve({ id: 5, name: 'Red Rising' })),
  };
  const requests = { submit: vi.fn(() => Promise.resolve({ request: { id: 300 } })) };
  const service = new WatchUpgradeRequestService(repository as never, upgrades as never, catalog as never, requests as never);
  return { service, repository, requests, upgrades };
}

describe('Get the better edition', () => {
  it('files one request past the library check for the tapped book, and logs it as an upgrade', async () => {
    const { service, repository, requests } = setup();
    expect(await service.requestBetterEdition(11, USER)).toEqual({ requestId: 300 });
    expect(requests.submit).toHaveBeenCalledWith(
      expect.objectContaining({ mediaKind: 'audiobook', title: 'Red God', seriesName: 'Red Rising', seriesIndex: 7, requestAnyway: true }),
      USER,
    );
    expect(requests.submit.mock.calls[0]![0]).not.toHaveProperty('targetBookId');
    expect(repository.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: 'upgrade_requested', trackId: 11 }));
    expect(repository.updateTrack).toHaveBeenCalledWith(11, { state: 'requested', requestId: 300 });
    await expect(service.requestBetterEdition(11, USER)).rejects.toThrow('already asked');
    expect(requests.submit).toHaveBeenCalledTimes(1);
  });

  it('refuses a track with no better edition waiting, and lets a failed request be tapped again', async () => {
    const { service, requests, upgrades } = setup();
    upgrades.offers.mockResolvedValueOnce([]);
    await expect(service.requestBetterEdition(11, USER)).rejects.toThrow('No better edition');
    requests.submit.mockRejectedValueOnce(new Error('indexers down'));
    await expect(service.requestBetterEdition(11, USER)).rejects.toThrow('indexers down');
    expect(await service.requestBetterEdition(11, USER)).toEqual({ requestId: 300 });
  });

  it('is the only place in follows and series that can set requestAnyway', () => {
    const roots = [__dirname, join(__dirname, '..', 'series-catalog')];
    const hits: string[] = [];
    for (const root of roots) {
      for (const name of readdirSync(root, { recursive: true }) as string[]) {
        if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue;
        const text = readFileSync(join(root, name), 'utf8');
        if (text.includes('requestAnyway')) hits.push(name);
      }
    }
    expect(hits).toEqual(['watch-upgrade-request.service.ts']);
    const source = readFileSync(join(__dirname, 'watch-upgrade-request.service.ts'), 'utf8');
    expect(source.match(/requestAnyway/g)).toHaveLength(1);
    const tapHandler = source.slice(source.indexOf('async requestBetterEdition('));
    expect(tapHandler).toContain('requestAnyway: true');
  });
});
