import { DiscoverPace } from './discover-pace';
import type { GoodreadsPaceRepository } from './goodreads-pace.repository';

function store(stored: number | null = null) {
  return {
    pausedUntil: vi.fn(() => Promise.resolve(stored)),
    extendPause: vi.fn<(until: number) => Promise<void>>(() => Promise.resolve()),
  };
}

describe('The shared Goodreads pause', () => {
  it('keeps a pause that was still running when the server stopped', async () => {
    const pace = new DiscoverPace(store(5_000) as unknown as GoodreadsPaceRepository);
    await pace.onModuleInit();
    expect(pace.isPaused(4_999)).toBe(true);
    expect(pace.isPaused(5_000)).toBe(false);
  });

  it('stores every pause, and only ever moves its end later', async () => {
    const saved = store();
    const pace = new DiscoverPace(saved as unknown as GoodreadsPaceRepository);
    pace.pause(9_000);
    pace.pause(3_000);
    expect(saved.extendPause).toHaveBeenNthCalledWith(1, 9_000);
    expect(pace.pausedUntil).toBe(9_000);
    await pace.onModuleInit();
    expect(pace.pausedUntil).toBe(9_000);
  });

  it('still pauses in memory when the database cannot be read or written', async () => {
    const broken = {
      pausedUntil: vi.fn(() => Promise.reject(new Error('db down'))),
      extendPause: vi.fn(() => Promise.reject(new Error('db down'))),
    };
    const pace = new DiscoverPace(broken as unknown as GoodreadsPaceRepository);
    await expect(pace.onModuleInit()).resolves.toBeUndefined();
    pace.pause(7_000);
    await Promise.resolve();
    expect(pace.isPaused(6_999)).toBe(true);
  });

  it('works without a store, as the fetcher tests build it', () => {
    const pace = new DiscoverPace();
    pace.pause(2_000);
    expect(pace.isPaused(1_999)).toBe(true);
  });
});
