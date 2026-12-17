import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StorygraphServerBlockService } from './storygraph-server-block.service';

const MINUTE = 60_000;

describe('StorygraphServerBlockService', () => {
  let block: StorygraphServerBlockService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T12:00:00.000Z'));
    block = new StorygraphServerBlockService();
  });

  afterEach(() => {
    block.onModuleDestroy();
    vi.useRealTimers();
  });

  it('is clear until a challenge is recorded', () => {
    expect(block.isBlocked()).toBe(false);
    expect(block.current()).toBeNull();
  });

  it('pauses for 30 minutes after the first challenge and doubles on each new one, up to 6 hours', () => {
    const waits: number[] = [];
    for (let i = 0; i < 6; i++) {
      const started = Date.now();
      const state = block.recordBlock(1);
      waits.push(Date.parse(state.retryAt) - started);
      vi.setSystemTime(Date.parse(state.retryAt) + 1);
    }
    expect(waits).toEqual([30, 60, 120, 240, 360, 360].map((minutes) => minutes * MINUTE));
  });

  it('does not lengthen the pause when several requests hit the same block', () => {
    const first = block.recordBlock(1);
    const second = block.recordBlock(2);
    expect(second).toEqual(first);
    expect(block.current()).toEqual({ detectedAt: '2026-12-17T12:00:00.000Z', retryAt: '2026-12-17T12:30:00.000Z' });
  });

  it('retries every waiting user once when the pause ends', async () => {
    const retry = vi.fn().mockResolvedValue(undefined);
    block.onRetry(retry);
    block.recordBlock(1);
    block.deferUntilClear(2);
    block.deferUntilClear(1);

    await vi.advanceTimersByTimeAsync(30 * MINUTE - 1);
    expect(retry).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(block.isBlocked()).toBe(false);
    expect(retry.mock.calls.map(([userId]) => userId).sort()).toEqual([1, 2]);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it('keeps retrying other users when one retry fails', async () => {
    const retry = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined);
    block.onRetry(retry);
    block.recordBlock(1);
    block.deferUntilClear(2);
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it('starts again from 30 minutes after a success', () => {
    block.recordBlock(1);
    vi.setSystemTime(Date.now() + 31 * MINUTE);
    block.recordBlock(1);
    block.recordSuccess();
    expect(block.current()).toBeNull();
    const state = block.recordBlock(1);
    expect(Date.parse(state.retryAt) - Date.now()).toBe(30 * MINUTE);
  });
});
