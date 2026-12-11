import { BadRequestException } from '@nestjs/common';
import { DISCOVER_SHELF_KEYS, type DiscoverShelfKey, type DiscoverShelfPreferences } from '@bookorbit/types';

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

/** Stored choices made whole: unknown keys dropped, every known shelf present once, new shelves in their default place at the end. */
export function normalizePreferences(data: Record<string, unknown> | null): DiscoverShelfPreferences {
  const stored = Array.isArray(data?.order) ? (data.order as unknown[]) : [];
  const order = [...new Set(stored.filter((key): key is DiscoverShelfKey => typeof key === 'string' && KNOWN.has(key)))];
  for (const key of DISCOVER_SHELF_KEYS) if (!order.includes(key)) order.push(key);
  const hidden = Array.isArray(data?.hidden) ? (data.hidden as unknown[]) : [];
  return { order, hidden: [...new Set(hidden.filter((key): key is DiscoverShelfKey => typeof key === 'string' && KNOWN.has(key)))] };
}

/** A save names only known shelves, each once; anything else is refused rather than silently dropped. */
export function validatePreferences(body: { order?: unknown; hidden?: unknown }): DiscoverShelfPreferences {
  const check = (value: unknown, field: string): DiscoverShelfKey[] => {
    if (!Array.isArray(value) || value.some((key) => typeof key !== 'string' || !KNOWN.has(key)) || new Set(value).size !== value.length) {
      throw new BadRequestException(`${field} must list known Discover shelves, each once`);
    }
    return value as DiscoverShelfKey[];
  };
  return normalizePreferences({ order: check(body.order ?? [], 'order'), hidden: check(body.hidden ?? [], 'hidden') });
}
