import { CLOCK_FLOOR_MS, legacyKeyTimes, pruneClock, serverTimes, untimedResetAt } from './reader-settings-clock';

const NOW = 1_800_000_000_000;
const clock = (keyTimes: Record<string, number> = {}, resetAt: number | null = null) => ({ resetAt, keyTimes });

describe('server times of a change', () => {
  it('moves times stamped on a device clock by how far that clock is off, then keeps them no later than now', () => {
    const times = serverTimes(['fontSize', 'lineHeight'], { fontSize: 1_000, lineHeight: 9_000 }, 5_000, NOW, clock());
    expect(times).toEqual({ fontSize: NOW - 4_000, lineHeight: NOW });
  });

  it('takes times already in server time as they are, without going past now', () => {
    expect(serverTimes(['fontSize'], { fontSize: NOW - 10 }, undefined, NOW, clock())).toEqual({ fontSize: NOW - 10 });
    expect(serverTimes(['fontSize'], { fontSize: NOW + 60_000 }, undefined, NOW, clock())).toEqual({ fontSize: NOW });
  });

  it('never goes further back than the floor, past which an unsent change is dropped anyway', () => {
    expect(serverTimes(['fontSize'], { fontSize: 1 }, undefined, NOW, clock())).toEqual({ fontSize: NOW - CLOCK_FLOOR_MS });
  });

  it('gives a change sent without times a time after everything kept, so arrival order decides as before', () => {
    expect(serverTimes(['fontSize', 'lineHeight'], undefined, undefined, NOW, clock({ fontSize: NOW + 5 }, NOW + 9))).toEqual({
      fontSize: NOW + 10,
      lineHeight: NOW + 10,
    });
    expect(serverTimes(['fontSize'], undefined, undefined, NOW, clock())).toEqual({ fontSize: NOW });
  });

  it('ties a change sent without times with a stored time ahead of now instead of passing it, as later arrival wins ties', () => {
    expect(serverTimes(['fontSize'], undefined, undefined, NOW, clock({ fontSize: NOW + 3 }))).toEqual({ fontSize: NOW + 3 });
  });

  it('places a reset sent without a time after every change kept', () => {
    expect(untimedResetAt(NOW, clock({ fontSize: NOW + 3 }, NOW + 1))).toBe(NOW + 3);
    expect(untimedResetAt(NOW, clock())).toBe(NOW);
  });
});

describe('settings saved before changes had times', () => {
  it('count as changed when their row last changed, and keep that time from then on', () => {
    expect(legacyKeyTimes({ fontSize: 18, lineHeight: 1.5 }, { lineHeight: 50 }, 40)).toEqual({ fontSize: 40, lineHeight: 50 });
  });
});

describe('pruning the clock', () => {
  it('drops the times of dropped settings and a reset older than the floor, never the time of a kept setting', () => {
    const old = NOW - CLOCK_FLOOR_MS - 1;
    expect(pruneClock({ fontSize: 18 }, clock({ fontSize: old, themeName: old, lineHeight: NOW }, old), NOW)).toEqual({
      resetAt: null,
      keyTimes: { fontSize: old, lineHeight: NOW },
    });
  });
});
