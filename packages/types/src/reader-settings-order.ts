/**
 * Reader settings are saved by several tabs, browsers and apps, and a change can reach the server
 * long after it was made (held offline, retried, kept by a tab whose storage was full). The server
 * therefore keeps, for every setting, the change with the latest time, not the latest arrival:
 *
 * - a set or a drop of a key is kept when its time is not older than the key's stored time
 *   (two changes made at the same time go to the later arrival) and is later than the last reset;
 * - a reset at a time drops every key changed at or before it, and nothing changed after it;
 * - a dropped key keeps its time, so an older value arriving later stays out.
 */

export interface SettingsClock {
  /** When the settings were last reset, in ms, or null. */
  resetAt: number | null;
  /** When each key was last set or dropped, in ms. */
  keyTimes: Record<string, number>;
}

export interface OrderedSettings {
  settings: Record<string, unknown>;
  clock: SettingsClock;
}

export interface TimedChange {
  set: Record<string, unknown>;
  unset: string[];
  /** One time per key of `set` and `unset`. */
  times: Record<string, number>;
}

export function emptyOrderedSettings(): OrderedSettings {
  return { settings: {}, clock: { resetAt: null, keyTimes: {} } };
}

// Maps without a prototype, so a key such as `__proto__` stays a plain key.
function mapOf<T>(record: Record<string, T>): Map<string, T> {
  return new Map(Object.entries(record));
}

function recordOf<T>(map: Map<string, T>): Record<string, T> {
  return Object.fromEntries(map) as Record<string, T>;
}

function keeps(clock: SettingsClock, key: string, at: number): boolean {
  const stored = Object.hasOwn(clock.keyTimes, key) ? clock.keyTimes[key]! : -Infinity;
  return at >= stored && at > (clock.resetAt ?? -Infinity);
}

/** Applies the keys of `change` that are newer than what is kept; older ones are left out. */
export function applyTimedChange(state: OrderedSettings, change: TimedChange): OrderedSettings {
  const settings = mapOf(state.settings);
  const keyTimes = mapOf(state.clock.keyTimes);
  const timeOf = mapOf(change.times);
  for (const key of change.unset) {
    const at = timeOf.get(key);
    if (at === undefined || !keeps(state.clock, key, at)) continue;
    settings.delete(key);
    keyTimes.set(key, at);
  }
  for (const [key, value] of Object.entries(change.set)) {
    const at = timeOf.get(key);
    if (at === undefined || !keeps(state.clock, key, at)) continue;
    settings.set(key, value);
    keyTimes.set(key, at);
  }
  return { settings: recordOf(settings), clock: { resetAt: state.clock.resetAt, keyTimes: recordOf(keyTimes) } };
}

/** A reset at `at`: every key changed at or before it goes, keys changed after it stay. */
export function applyTimedReset(state: OrderedSettings, at: number): OrderedSettings {
  const resetAt = Math.max(at, state.clock.resetAt ?? -Infinity);
  const keyTimes = new Map([...mapOf(state.clock.keyTimes)].filter(([, time]) => time > resetAt));
  const settings = new Map([...mapOf(state.settings)].filter(([key]) => keyTimes.has(key)));
  return { settings: recordOf(settings), clock: { resetAt, keyTimes: recordOf(keyTimes) } };
}
