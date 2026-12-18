import type { SettingsClock } from '@bookorbit/types';

/**
 * How far back a change time may go. A client drops a change still unsent after a day, so a time
 * older than this can no longer decide anything; it also bounds a device clock that is far behind.
 */
export const CLOCK_FLOOR_MS = 2 * 24 * 60 * 60 * 1000;

function storedTime(clock: SettingsClock, key: string): number {
  return Object.hasOwn(clock.keyTimes, key) ? clock.keyTimes[key]! : -Infinity;
}

/**
 * The server time of each changed key. Times a client stamped on its own clock come with `sentAt`,
 * its clock when the request left, and are moved by how far that clock is off. Times already in
 * server time come without it. Either way a time is kept between the floor and now, so nothing is
 * stored in the future. A change sent without times (an older client) is placed after everything
 * kept, which is the arrival order every client had before.
 */
export function serverTimes(
  keys: string[],
  times: Record<string, number> | undefined,
  sentAt: number | undefined,
  now: number,
  clock: SettingsClock,
): Record<string, number> {
  const result = new Map<string, number>();
  if (!times) {
    // A tie with the stored time is enough: two changes at one time go to the later arrival.
    for (const key of keys) result.set(key, Math.max(now, storedTime(clock, key), (clock.resetAt ?? -Infinity) + 1));
    return Object.fromEntries(result);
  }
  const offset = sentAt === undefined ? 0 : now - sentAt;
  for (const key of keys) result.set(key, Math.min(now, Math.max(now - CLOCK_FLOOR_MS, times[key]! + offset)));
  return Object.fromEntries(result);
}

/** A reset sent without a time wipes everything kept: it wins ties, so the latest kept time is enough. */
export function untimedResetAt(now: number, clock: SettingsClock): number {
  return Math.max(now, clock.resetAt ?? -Infinity, ...Object.values(clock.keyTimes));
}

/** Settings stored before changes had times count as changed when their row last changed. */
export function legacyKeyTimes(settings: Record<string, unknown>, keyTimes: Record<string, number>, rowChangedAt: number): Record<string, number> {
  const result = new Map(Object.entries(keyTimes));
  for (const key of Object.keys(settings)) if (!result.has(key)) result.set(key, rowChangedAt);
  return Object.fromEntries(result);
}

/** Drops what can no longer decide anything: the times of dropped settings and a reset older than the floor. */
export function pruneClock(settings: Record<string, unknown>, clock: SettingsClock, now: number): SettingsClock {
  const floor = now - CLOCK_FLOOR_MS;
  const keyTimes = Object.fromEntries(Object.entries(clock.keyTimes).filter(([key, time]) => Object.hasOwn(settings, key) || time >= floor));
  return { resetAt: clock.resetAt !== null && clock.resetAt >= floor ? clock.resetAt : null, keyTimes };
}
