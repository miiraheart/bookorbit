import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { DISCOVER_SHELF_KEYS } from '@bookorbit/types';

import { normalizePreferences, UserRateLimiter, validatePreferences } from './discover-limits';
import { DiscoverPace } from './discover-pace';

describe('UserRateLimiter', () => {
  it('lets each user take a few uses per window, apart from other users, and says when to retry', () => {
    let now = 0;
    const limiter = new UserRateLimiter(2, 60_000, () => now);
    expect([limiter.tryTake(1), limiter.tryTake(1), limiter.tryTake(1)]).toEqual([true, true, false]);
    expect(limiter.tryTake(2)).toBe(true);
    now = 15_000;
    expect(limiter.retryAfterSeconds(1)).toBe(45);
    now = 60_001;
    expect(limiter.tryTake(1)).toBe(true);
  });
});

describe('DiscoverPace', () => {
  it('runs one piece of work at a time, in the order asked', async () => {
    const pace = new DiscoverPace();
    const events: string[] = [];
    let release!: () => void;
    const first = pace.exclusive(async () => {
      events.push('first start');
      await new Promise<void>((resolve) => (release = resolve));
      events.push('first end');
    });
    const second = pace.exclusive(() => {
      events.push('second');
      return Promise.resolve();
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(['first start']);
    release();
    await Promise.all([first, second]);
    expect(events).toEqual(['first start', 'first end', 'second']);
  });
});

describe('Discover shelf preferences', () => {
  it('fills in every shelf in the default order when nothing is stored', () => {
    expect(normalizePreferences(null)).toEqual({
      order: [...DISCOVER_SHELF_KEYS],
      hidden: [],
      hiddenBooks: [],
      hiddenAuthors: [],
      hiddenLists: [],
      levels: { min: 'B1', max: 'B2', maxUnknownPerPage: null },
    });
  });

  it('keeps her order, drops unknown keys, and puts shelves added later at the end', () => {
    const stored = { order: ['hidden-gems', 'nope', 'top-week', 'hidden-gems'], hidden: ['france', 'gone'] };
    const preferences = normalizePreferences(stored);
    expect(preferences.order.slice(0, 3)).toEqual(['hidden-gems', 'top-week', 'top-month']);
    expect(preferences.order).toHaveLength(DISCOVER_SHELF_KEYS.length);
    expect(preferences.hidden).toEqual(['france']);
  });

  it('refuses a save that names an unknown shelf or one twice', () => {
    const none = normalizePreferences(null);
    expect(() => validatePreferences({ order: ['top-week', 'bogus'], hidden: [] }, none)).toThrow(BadRequestException);
    expect(() => validatePreferences({ order: ['top-week', 'top-week'], hidden: [] }, none)).toThrow(BadRequestException);
    expect(() => validatePreferences({ order: 'top-week', hidden: [] }, none)).toThrow(BadRequestException);
    expect(validatePreferences({ order: ['for-you'], hidden: ['top-year'] }, none)).toMatchObject({ hidden: ['top-year'] });
  });

  it('refuses reading levels below B1 and levels out of order', () => {
    const none = normalizePreferences(null);
    const save = (levels: unknown) => validatePreferences({ levels } as never, none);
    expect(() => save({ min: 'A2', max: 'B1', maxUnknownPerPage: null })).toThrow(BadRequestException);
    expect(() => save({ min: 'A1', max: 'A2+', maxUnknownPerPage: null })).toThrow(BadRequestException);
    expect(() => save({ min: 'C1', max: 'B2', maxUnknownPerPage: null })).toThrow(BadRequestException);
    expect(save({ min: 'B1', max: 'C1', maxUnknownPerPage: 8 })).toMatchObject({ levels: { min: 'B1', max: 'C1', maxUnknownPerPage: 8 } });
  });
});
