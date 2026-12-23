import { DiscoverChallengeError, DiscoverThrottledError } from './discover-fetcher';
import { fakeStops } from './discover-source-stops.test-helpers';

const NOW = Date.parse('2026-12-24T03:40:00.000Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe('DiscoverSourceStops', () => {
  it('writes a stop with a stable code and the site message kept apart, named after its pass, and tells the Jobs page', async () => {
    const { stops, rows, changes } = fakeStops();

    await stops.stop('noosfere', new DiscoverChallengeError('/livres/parutions.asp', 'www.noosfere.org'), NOW, undefined, 12);
    await stops.stop('checks', new DiscoverThrottledError('/book/show/1', 429), NOW, 18 * HOUR);

    expect(rows[0]).toMatchObject({ source: 'noosfere', code: 'challenge', stoppedAt: new Date(NOW), until: new Date(NOW + DAY), runId: 12 });
    expect(rows[0]!.detail).toMatch(/noosfere/);
    expect(rows[1]).toMatchObject({ source: 'checks', code: 'throttled', until: new Date(NOW + 18 * HOUR), runId: null });
    expect(changes.notify).toHaveBeenCalledTimes(2);
    expect(changes.notify).toHaveBeenCalledWith({ type: 'discover-source-pause', ownerId: null, state: true });
  });

  it('answers the stop still running for a source, and none once it ran out', async () => {
    const { stops } = fakeStops();
    await stops.stop('paris', new DiscoverChallengeError('/x', 'opendata.paris.fr'), NOW, HOUR);

    expect(await stops.active('paris', NOW + HOUR - 1)).toEqual({
      until: new Date(NOW + HOUR).toISOString(),
      code: 'challenge',
      detail: expect.any(String),
    });
    expect(await stops.active('paris', NOW + HOUR)).toBeNull();
    expect(await stops.active('noosfere', NOW)).toBeNull();
    expect([...(await stops.all(NOW)).keys()]).toEqual(['paris']);
  });

  it('pauses all of Goodreads at once, before the stop is written, and records it named after its pass', async () => {
    const { stops, rows, pace, repo } = fakeStops();
    let pausedWhenWritten = false;
    const insert = repo.insert;
    repo.insert = (stop) => {
      pausedWhenWritten = pace.isPaused(NOW + HOUR);
      return insert(stop);
    };

    await stops.pauseGoodreads(new DiscoverChallengeError('/book/show/1'), NOW, 7);

    expect(pausedWhenWritten).toBe(true);
    expect(pace.pausedUntil).toBe(NOW + 6 * HOUR);
    expect(rows[0]).toMatchObject({ source: 'goodreads', code: 'challenge', until: new Date(NOW + 6 * HOUR), runId: 7 });
  });

  it('keeps Goodreads paused when the pause cannot be written', async () => {
    const { stops, pace, repo } = fakeStops();
    repo.insert = () => Promise.reject(new Error('db gone'));

    await expect(stops.pauseGoodreads(new DiscoverThrottledError('/list/show/1', 503), NOW)).resolves.toBeUndefined();
    expect(pace.isPaused(NOW + HOUR)).toBe(true);
  });

  it('holds a Goodreads pause still running after a restart, and starts unpaused when none runs or none can be read', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW + HOUR);
    const before = fakeStops();
    await before.stops.pauseGoodreads(new DiscoverChallengeError('/book/show/1'), NOW);

    const after = fakeStops();
    after.repo.active = before.repo.active;
    await after.stops.onModuleInit();
    expect(after.pace.pausedUntil).toBe(NOW + 6 * HOUR);

    const fresh = fakeStops();
    await fresh.stops.onModuleInit();
    expect(fresh.pace.pausedUntil).toBe(0);
    fresh.repo.active = () => Promise.reject(new Error('db gone'));
    await expect(fresh.stops.onModuleInit()).resolves.toBeUndefined();
    vi.useRealTimers();
  });
});
