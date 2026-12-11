import { BadRequestException } from '@nestjs/common';

import { authorKey } from './discover-hidden';
import { isCefr, levelIndex, normalizeLevels } from './discover-levels';
import { DISCOVER_SHELF_KEYS, type DiscoverHiddenEntry, type DiscoverShelfKey, type DiscoverShelfPreferences } from '@bookorbit/types';

/** At most `limit` uses per user in any `windowMs`. Only uses that are taken count, so a refused one costs nothing. */
export class UserRateLimiter {
  private readonly uses = new Map<number, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private recent(userId: number): number[] {
    const since = this.now() - this.windowMs;
    const kept = (this.uses.get(userId) ?? []).filter((at) => at > since);
    this.uses.set(userId, kept);
    return kept;
  }

  /** Whether a use would be allowed now, without taking it. */
  canTake(userId: number): boolean {
    return this.recent(userId).length < this.limit;
  }

  tryTake(userId: number): boolean {
    const recent = this.recent(userId);
    if (recent.length >= this.limit) return false;
    recent.push(this.now());
    return true;
  }

  /** Seconds until the oldest use leaves the window. */
  retryAfterSeconds(userId: number): number {
    const oldest = this.recent(userId)[0];
    return oldest === undefined ? 0 : Math.max(1, Math.ceil((oldest + this.windowMs - this.now()) / 1000));
  }
}

const KNOWN = new Set<string>(DISCOVER_SHELF_KEYS);

/** Books and authors a user may hide, each. */
export const HIDDEN_LIMIT = 2000;

function isHiddenEntry(value: unknown): value is DiscoverHiddenEntry {
  const entry = value as Partial<DiscoverHiddenEntry> | null;
  return (
    typeof entry?.key === 'string' &&
    entry.key.length > 0 &&
    entry.key.length <= 300 &&
    typeof entry.label === 'string' &&
    entry.label.length <= 300 &&
    typeof entry.hiddenAt === 'string' &&
    !Number.isNaN(Date.parse(entry.hiddenAt))
  );
}

/** Stored hidden entries, each key once, newest kept last. */
function hiddenEntries(value: unknown): DiscoverHiddenEntry[] {
  const entries = Array.isArray(value) ? value.filter(isHiddenEntry) : [];
  const byKey = new Map(entries.map((entry) => [entry.key, { key: entry.key, label: entry.label, hiddenAt: entry.hiddenAt }]));
  return [...byKey.values()].slice(-HIDDEN_LIMIT);
}

function checkLevels(value: unknown): unknown {
  const levels = (value ?? {}) as Record<string, unknown>;
  const unknown = levels.maxUnknownPerPage;
  const ok =
    isCefr(levels.min) &&
    isCefr(levels.max) &&
    levelIndex(levels.min) <= levelIndex(levels.max) &&
    (unknown === null || (typeof unknown === 'number' && Number.isFinite(unknown) && unknown >= 0 && unknown <= 500));
  if (!ok) throw new BadRequestException('levels must give a CEFR min and max in order, and at most 500 unknown words a page or none');
  return value;
}

/** Stored choices made whole: unknown keys dropped, every known shelf present once, new shelves in their default place at the end. */
export function normalizePreferences(data: Record<string, unknown> | null): DiscoverShelfPreferences {
  const stored = Array.isArray(data?.order) ? (data.order as unknown[]) : [];
  const order = [...new Set(stored.filter((key): key is DiscoverShelfKey => typeof key === 'string' && KNOWN.has(key)))];
  for (const key of DISCOVER_SHELF_KEYS) if (!order.includes(key)) order.push(key);
  const hidden = Array.isArray(data?.hidden) ? (data.hidden as unknown[]) : [];
  return {
    order,
    hidden: [...new Set(hidden.filter((key): key is DiscoverShelfKey => typeof key === 'string' && KNOWN.has(key)))],
    hiddenBooks: hiddenEntries(data?.hiddenBooks),
    hiddenAuthors: hiddenEntries(data?.hiddenAuthors).map((entry) => ({ ...entry, key: authorKey(entry.key) })),
    hiddenLists: hiddenEntries(data?.hiddenLists),
    levels: normalizeLevels(data?.levels),
  };
}

export interface PreferencesBody {
  order?: unknown;
  hidden?: unknown;
  hiddenBooks?: unknown;
  hiddenAuthors?: unknown;
  hiddenLists?: unknown;
  levels?: unknown;
}

/**
 * A save names only known shelves, each once, and well formed hidden entries; anything else is refused
 * rather than silently dropped. A part the save leaves out keeps what is stored.
 */
export function validatePreferences(body: PreferencesBody, stored: DiscoverShelfPreferences): DiscoverShelfPreferences {
  const entries = (value: unknown, field: 'hiddenBooks' | 'hiddenAuthors' | 'hiddenLists'): DiscoverHiddenEntry[] => {
    if (value === undefined) return stored[field];
    if (!Array.isArray(value) || value.length > HIDDEN_LIMIT || !value.every(isHiddenEntry)) {
      throw new BadRequestException(`${field} must list at most ${HIDDEN_LIMIT} entries with a key, a label and a date`);
    }
    return value;
  };
  const check = (value: unknown, field: string): DiscoverShelfKey[] => {
    if (!Array.isArray(value) || value.some((key) => typeof key !== 'string' || !KNOWN.has(key)) || new Set(value).size !== value.length) {
      throw new BadRequestException(`${field} must list known Discover shelves, each once`);
    }
    return value as DiscoverShelfKey[];
  };
  return normalizePreferences({
    order: body.order === undefined ? stored.order : check(body.order, 'order'),
    hidden: body.hidden === undefined ? stored.hidden : check(body.hidden, 'hidden'),
    hiddenBooks: entries(body.hiddenBooks, 'hiddenBooks'),
    hiddenAuthors: entries(body.hiddenAuthors, 'hiddenAuthors'),
    hiddenLists: entries(body.hiddenLists, 'hiddenLists'),
    levels: body.levels === undefined ? stored.levels : checkLevels(body.levels),
  });
}
