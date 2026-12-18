import { BadRequestException } from '@nestjs/common';

import { authorKey } from './discover-hidden';
import {
  DISCOVER_HIDDEN_LIMIT_ERROR_CODE,
  DISCOVER_SHELF_KEYS,
  type DiscoverHiddenEntry,
  type DiscoverHiddenKind,
  type DiscoverShelfKey,
  type DiscoverShelfPreferences,
} from '@bookorbit/types';
import { isOfferedLevel, levelIndex, normalizeLevels } from './discover-levels';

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
    isOfferedLevel(levels.min) &&
    isOfferedLevel(levels.max) &&
    levelIndex(levels.min) <= levelIndex(levels.max) &&
    (unknown === null || (typeof unknown === 'number' && Number.isFinite(unknown) && unknown >= 0 && unknown <= 500));
  if (!ok) throw new BadRequestException('levels must give a CEFR min and max from B1 up, in order, and at most 500 unknown words a page or none');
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
  levels?: unknown;
}

const HIDDEN_FIELD = { books: 'hiddenBooks', authors: 'hiddenAuthors', lists: 'hiddenLists' } as const satisfies Record<
  DiscoverHiddenKind,
  keyof DiscoverShelfPreferences
>;

const hiddenEntryKey = (kind: DiscoverHiddenKind, key: string) => (kind === 'authors' ? authorKey(key) : key);

/** The stored choices with one more hidden entry, last and dated now; an entry with the same key moves there. */
export function withHiddenEntry(
  stored: DiscoverShelfPreferences,
  kind: DiscoverHiddenKind,
  entry: { key: string; label: string },
  hiddenAt: string,
): DiscoverShelfPreferences {
  const added = { key: hiddenEntryKey(kind, entry.key), label: entry.label, hiddenAt };
  if (!isHiddenEntry(added)) throw new BadRequestException(`A hidden ${kind} entry needs a key and a label of at most 300 characters`);
  const field = HIDDEN_FIELD[kind];
  const others = stored[field].filter((existing) => existing.key !== added.key);
  if (others.length >= HIDDEN_LIMIT) {
    throw new BadRequestException({
      message: `At most ${HIDDEN_LIMIT} hidden ${kind} can be kept; show some again first`,
      errorCode: DISCOVER_HIDDEN_LIMIT_ERROR_CODE,
      errorMeta: { limit: HIDDEN_LIMIT },
    });
  }
  return normalizePreferences({ ...stored, [field]: [...others, added] });
}

/** The stored choices without the hidden entry of that key. */
export function withoutHiddenEntry(stored: DiscoverShelfPreferences, kind: DiscoverHiddenKind, key: string): DiscoverShelfPreferences {
  const field = HIDDEN_FIELD[kind];
  const removed = hiddenEntryKey(kind, key);
  return { ...stored, [field]: stored[field].filter((existing) => existing.key !== removed) };
}

/**
 * A shelf save names only known shelves, each once; anything else is refused rather than silently dropped.
 * A part the save leaves out keeps what is stored, and hidden entries are only ever edited one at a time.
 */
export function validatePreferences(body: PreferencesBody, stored: DiscoverShelfPreferences): DiscoverShelfPreferences {
  const check = (value: unknown, field: string): DiscoverShelfKey[] => {
    if (!Array.isArray(value) || value.some((key) => typeof key !== 'string' || !KNOWN.has(key)) || new Set(value).size !== value.length) {
      throw new BadRequestException(`${field} must list known Discover shelves, each once`);
    }
    return value as DiscoverShelfKey[];
  };
  return normalizePreferences({
    ...stored,
    order: body.order === undefined ? stored.order : check(body.order, 'order'),
    hidden: body.hidden === undefined ? stored.hidden : check(body.hidden, 'hidden'),
    levels: body.levels === undefined ? stored.levels : checkLevels(body.levels),
  });
}
