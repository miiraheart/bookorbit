import { vi } from 'vitest';
import type { SettingsClock } from '@bookorbit/types';

import type { StoredInOrder, WrittenInOrder } from '../../src/modules/reader-preferences/reader-settings-ordering';

interface Kept {
  settings: Record<string, unknown> | null;
  changedAt: number | null;
  clock: SettingsClock;
}

const empty = (): Kept => ({ settings: null, changedAt: null, clock: { resetAt: null, keyTimes: {} } });

/**
 * The repository in memory, for service tests: a save runs `decide` on what is kept, as the real
 * one does inside its lock, and keeps what it returns. Only for tests.
 */
export function fakeReaderPreferencesRepository(rowTime = () => Date.now()) {
  const books = new Map<string, Kept>();
  const defaults = new Map<string, Kept>();

  function save(map: Map<string, Kept>, id: string, decide: (stored: StoredInOrder) => WrittenInOrder): WrittenInOrder {
    const kept = map.get(id) ?? empty();
    const next = decide({ settings: kept.settings, rowChangedAt: kept.settings ? kept.changedAt : null, clock: kept.clock });
    map.set(id, { settings: next.settings, changedAt: next.settings ? rowTime() : null, clock: next.clock });
    return next;
  }

  const repo = {
    findPreference: vi.fn((userId: number, bookFileId: number) => {
      const settings = books.get(`${userId}:${bookFileId}`)?.settings;
      return Promise.resolve(settings ? { settings } : undefined);
    }),
    findAllDefaults: vi.fn((userId: number) =>
      Promise.resolve(
        [...defaults].flatMap(([id, kept]) => {
          const [user, formatGroup] = id.split(':');
          return Number(user) === userId && kept.settings ? [{ formatGroup: formatGroup!, settings: kept.settings }] : [];
        }),
      ),
    ),
    savePreferenceInOrder: vi.fn((userId: number, bookFileId: number, decide: (stored: StoredInOrder) => WrittenInOrder) =>
      Promise.resolve(save(books, `${userId}:${bookFileId}`, decide)),
    ),
    saveDefaultInOrder: vi.fn((userId: number, formatGroup: string, decide: (stored: StoredInOrder) => WrittenInOrder) =>
      Promise.resolve(save(defaults, `${userId}:${formatGroup}`, decide)),
    ),
  };

  return {
    repo,
    /** The kept settings of a book, or null without a row. */
    preference: (userId: number, bookFileId: number) => books.get(`${userId}:${bookFileId}`)?.settings ?? null,
    preferenceClock: (userId: number, bookFileId: number) => books.get(`${userId}:${bookFileId}`)?.clock ?? empty().clock,
    /** The kept default settings of a format, or null without a row. */
    defaultSettings: (userId: number, formatGroup: string) => defaults.get(`${userId}:${formatGroup}`)?.settings ?? null,
    defaultClock: (userId: number, formatGroup: string) => defaults.get(`${userId}:${formatGroup}`)?.clock ?? empty().clock,
    /** Seeds a stored row, as if saved before changes had times. */
    seedDefault: (userId: number, formatGroup: string, settings: Record<string, unknown>) =>
      defaults.set(`${userId}:${formatGroup}`, { settings, changedAt: rowTime(), clock: { resetAt: null, keyTimes: {} } }),
    seedPreference: (userId: number, bookFileId: number, settings: Record<string, unknown>) =>
      books.set(`${userId}:${bookFileId}`, { settings, changedAt: rowTime(), clock: { resetAt: null, keyTimes: {} } }),
  };
}
