import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StorygraphServerBlockService } from './storygraph-server-block.service';

const MINUTE = 60_000;

const repo = {
  loadBlock: vi.fn(),
  saveBlock: vi.fn(),
  clearBlock: vi.fn(),
};

describe('StorygraphServerBlockService', () => {
  let block: StorygraphServerBlockService;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T12:00:00.000Z'));
    repo.loadBlock.mockResolvedValue(null);
    repo.saveBlock.mockResolvedValue(undefined);
    repo.clearBlock.mockResolvedValue(undefined);
    block = new StorygraphServerBlockService(repo as never);
    await block.onModuleInit();
  });

  afterEach(() => {
    block.onModuleDestroy();
    vi.useRealTimers();
  });

  it('is clear until a challenge is recorded', () => {
    expect(block.isBlocked()).toBe(false);
    expect(block.current()).toBeNull();
  });

  it('pauses for 30 minutes after the first challenge and doubles on each new one, up to 6 hours', async () => {
    const waits: number[] = [];
    for (let i = 0; i < 6; i++) {
      const started = Date.now();
      const state = await block.recordBlock(1);
      waits.push(Date.parse(state.retryAt) - started);
      vi.setSystemTime(Date.parse(state.retryAt) + 1);
    }
    expect(waits).toEqual([30, 60, 120, 240, 360, 360].map((minutes) => minutes * MINUTE));
  });

  it('keeps the pause in the database so a restart still honours it', async () => {
    await block.recordBlock(1);

    expect(repo.saveBlock).toHaveBeenCalledWith({
      detectedAt: new Date('2026-12-17T12:00:00.000Z'),
      retryAt: new Date('2026-12-17T12:30:00.000Z'),
      step: 1,
    });
  });

  it('does not lengthen the pause when several requests hit the same block', async () => {
    const first = await block.recordBlock(1);
    const second = await block.recordBlock(2);
    expect(second).toEqual(first);
    expect(repo.saveBlock).toHaveBeenCalledTimes(1);
    expect(block.current()).toEqual({ detectedAt: '2026-12-17T12:00:00.000Z', retryAt: '2026-12-17T12:30:00.000Z' });
  });

  it('runs the retry once the pause ends, and only then', async () => {
    const retry = vi.fn().mockResolvedValue(undefined);
    block.onRetry(retry);
    await block.recordBlock(1);

    await vi.advanceTimersByTimeAsync(30 * MINUTE - 1);
    expect(retry).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(block.isBlocked()).toBe(false);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('logs a failing retry instead of throwing out of the timer', async () => {
    const retry = vi.fn().mockRejectedValue(new Error('boom'));
    block.onRetry(retry);
    await block.recordBlock(1);
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('picks up a pause saved before a restart and retries when it ends', async () => {
    block.onModuleDestroy();
    repo.loadBlock.mockResolvedValue({
      id: 1,
      detectedAt: new Date('2026-12-17T11:50:00.000Z'),
      retryAt: new Date('2026-12-17T12:20:00.000Z'),
      step: 2,
    });
    const restarted = new StorygraphServerBlockService(repo as never);
    const retry = vi.fn().mockResolvedValue(undefined);
    restarted.onRetry(retry);
    await restarted.onModuleInit();

    expect(restarted.current()).toEqual({ detectedAt: '2026-12-17T11:50:00.000Z', retryAt: '2026-12-17T12:20:00.000Z' });
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(retry).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date('2026-12-17T12:25:00.000Z'));
    const next = await restarted.recordBlock(1);
    expect(Date.parse(next.retryAt) - Date.now()).toBe(120 * MINUTE);
    restarted.onModuleDestroy();
  });

  it('retries at once after a restart when the saved pause already ended', async () => {
    block.onModuleDestroy();
    repo.loadBlock.mockResolvedValue({
      id: 1,
      detectedAt: new Date('2026-12-17T10:00:00.000Z'),
      retryAt: new Date('2026-12-17T10:30:00.000Z'),
      step: 1,
    });
    const restarted = new StorygraphServerBlockService(repo as never);
    const retry = vi.fn().mockResolvedValue(undefined);
    restarted.onRetry(retry);
    await restarted.onModuleInit();

    expect(restarted.isBlocked()).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(retry).toHaveBeenCalledTimes(1);
    restarted.onModuleDestroy();
  });

  it('clears the saved pause on the first real page and starts again from 30 minutes', async () => {
    await block.recordBlock(1);
    vi.setSystemTime(Date.now() + 31 * MINUTE);
    await block.recordBlock(1);
    await block.recordSuccess();

    expect(repo.clearBlock).toHaveBeenCalledTimes(1);
    expect(block.current()).toBeNull();
    const state = await block.recordBlock(1);
    expect(Date.parse(state.retryAt) - Date.now()).toBe(30 * MINUTE);
  });

  it('writes nothing on a success while StoryGraph already answers', async () => {
    await block.recordSuccess();
    expect(repo.clearBlock).not.toHaveBeenCalled();
  });
});
