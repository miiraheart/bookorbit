import { applyTimedChange, applyTimedReset, type OrderedSettings, type SettingsClock } from '@bookorbit/types';

import { legacyKeyTimes, pruneClock, serverTimes, untimedResetAt } from './reader-settings-clock';

/** What is stored for one book or one format, read inside the save's lock. */
export interface StoredInOrder {
  settings: Record<string, unknown> | null;
  /** When the settings row last changed, in ms, or null without a row. */
  rowChangedAt: number | null;
  clock: SettingsClock;
}

/** What the save leaves: `settings` null means no settings row. */
export interface WrittenInOrder {
  settings: Record<string, unknown> | null;
  clock: SettingsClock;
}

export interface OrderScope {
  /** A book's rows: settings saved before changes had times count as changed with their row. */
  legacyTimes: boolean;
  /** A format's defaults: the built-in values kept under the row, so it stays a full object. */
  builtin: Record<string, unknown> | null;
  /** Settings a full save keeps when it leaves them out: an older client does not know them. */
  keepOmitted: readonly string[];
}

/** The server's now when the request arrived, and the client's clock when it left, for times on a device clock. */
export interface RequestClock {
  now: number;
  sentAt?: number;
}

export interface TimedPatch {
  set: Record<string, unknown>;
  unset: string[];
  /** One time per key of `set` and `unset`; none from an older client. */
  times?: Record<string, number>;
}

function current(stored: StoredInOrder, scope: OrderScope): OrderedSettings {
  const settings = stored.settings ?? {};
  const keyTimes =
    scope.legacyTimes && stored.rowChangedAt !== null ? legacyKeyTimes(settings, stored.clock.keyTimes, stored.rowChangedAt) : stored.clock.keyTimes;
  return { settings, clock: { resetAt: stored.clock.resetAt, keyTimes } };
}

/** Settings that carry a time: the built-in values under a format's defaults have none. */
function chosen(settings: Record<string, unknown>, clock: SettingsClock): string[] {
  return Object.keys(settings).filter((key) => Object.hasOwn(clock.keyTimes, key));
}

function finish(next: OrderedSettings, stored: StoredInOrder, scope: OrderScope, now: number, kept: boolean, foldBuiltin = true): WrittenInOrder {
  const clock = pruneClock(next.settings, next.clock, now);
  if (Object.keys(next.settings).length === 0) return { settings: null, clock };
  if (!scope.builtin || !foldBuiltin) return { settings: next.settings, clock };
  // A defaults row exists only for something the reader chose: a change not kept creates none.
  if (stored.settings === null && !kept) return { settings: null, clock };
  if (chosen(next.settings, clock).length === 0) return { settings: null, clock };
  return { settings: { ...scope.builtin, ...next.settings }, clock };
}

export function orderedPatch(stored: StoredInOrder, patch: TimedPatch, request: RequestClock, scope: OrderScope): WrittenInOrder {
  const state = current(stored, scope);
  const keys = [...Object.keys(patch.set), ...patch.unset];
  const times = serverTimes(keys, patch.times, request.sentAt, request.now, state.clock);
  const next = applyTimedChange(state, { set: patch.set, unset: patch.unset, times });
  const kept = keys.some((key) => next.clock.keyTimes[key] === times[key]);
  return finish(next, stored, scope, request.now, kept);
}

/** A reset at `changedAt`, or after everything kept when the client sent no time. */
export function orderedReset(stored: StoredInOrder, changedAt: number | undefined, request: RequestClock, scope: OrderScope): WrittenInOrder {
  const state = current(stored, scope);
  const at =
    changedAt === undefined
      ? untimedResetAt(request.now, state.clock)
      : serverTimes(['reset'], { reset: changedAt }, request.sentAt, request.now, state.clock).reset!;
  const next = applyTimedReset(state, at);
  // What survives a reset still sits on the built-in values, so a defaults row stays a full object.
  const survivors = Object.fromEntries(chosen(next.settings, next.clock).map((key) => [key, next.settings[key]]));
  return finish({ settings: survivors, clock: next.clock }, stored, scope, request.now, true);
}

/** A full save from an older client: every setting it sends, at arrival; every other one dropped, except those it does not know. */
export function orderedPut(stored: StoredInOrder, body: Record<string, unknown>, request: RequestClock, scope: OrderScope): WrittenInOrder {
  const state = current(stored, scope);
  const omitted = Object.keys(state.settings).filter((key) => !Object.hasOwn(body, key) && !scope.keepOmitted.includes(key));
  const keys = [...Object.keys(body), ...omitted];
  const times = serverTimes(keys, undefined, undefined, request.now, state.clock);
  // A full save is stored as it was sent, as before: nothing is folded under it.
  return finish(applyTimedChange(state, { set: body, unset: omitted, times }), stored, scope, request.now, true, false);
}
