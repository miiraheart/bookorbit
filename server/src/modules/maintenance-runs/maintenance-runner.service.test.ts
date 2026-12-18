import { describe, expect, it, vi } from 'vitest';

import type { MaintenanceRun } from '../../db/schema';
import { MaintenanceRunnerService } from './maintenance-runner.service';
import { MaintenanceTaskRegistry, type MaintenanceTask } from './maintenance-task.registry';

function run(overrides: Partial<MaintenanceRun> = {}): MaintenanceRun {
  const now = new Date('2026-12-18T10:00:00Z');
  return {
    id: 7,
    taskKey: 'audio-bitrate',
    signature: 'v1',
    status: 'running',
    attempt: 1,
    done: 0,
    total: null,
    failedCount: 0,
    extra: null,
    checkpoint: null,
    errorCode: null,
    workerId: 'w',
    notBefore: now,
    createdAt: now,
    startedAt: now,
    heartbeatAt: now,
    finishedAt: null,
    dismissedAt: null,
    ...overrides,
  };
}

function fakeRuns() {
  return {
    taskState: vi.fn().mockResolvedValue({ completed: false, active: false, failures: 0 }),
    lastStopped: vi.fn().mockResolvedValue(null),
    queue: vi.fn().mockImplementation((values: Partial<MaintenanceRun>) => Promise.resolve(run({ ...values, status: 'queued' }))),
    adopt: vi.fn().mockResolvedValue(run({ status: 'completed', errorCode: 'adopted' })),
    claimNext: vi.fn().mockResolvedValue(null),
    report: vi.fn().mockResolvedValue(true),
    finish: vi
      .fn()
      .mockImplementation((id: number, _worker: string, status: MaintenanceRun['status'], errorCode: string | null) =>
        Promise.resolve(run({ id, status, errorCode })),
      ),
    failStale: vi.fn().mockResolvedValue([]),
    cancel: vi.fn().mockImplementation((id: number) => Promise.resolve(run({ id, status: 'cancelled' }))),
    dismiss: vi.fn().mockImplementation((id: number) => Promise.resolve(run({ id, status: 'failed', dismissedAt: new Date() }))),
    findByIds: vi.fn().mockResolvedValue([]),
  };
}

function task(overrides: Partial<MaintenanceTask> = {}): MaintenanceTask {
  return {
    key: 'audio-bitrate',
    signature: 'v1',
    startDelayMs: 60_000,
    run: vi.fn().mockResolvedValue({ done: 3, total: 3, failed: 0 }),
    ...overrides,
  };
}

function setup(tasks: MaintenanceTask[] = [task()]) {
  const registry = new MaintenanceTaskRegistry();
  for (const t of tasks) registry.register(t);
  const runs = fakeRuns();
  const changes = { notify: vi.fn() };
  const runner = new MaintenanceRunnerService(registry, runs as never, changes as never);
  return { runner, runs, changes };
}

describe('MaintenanceRunnerService', () => {
  describe('at boot', () => {
    it('sweeps, then queues a task with no completed run to start after its delay', async () => {
      const { runner, runs, changes } = setup();
      const before = Date.now();

      await runner.onApplicationBootstrap();

      expect(runs.failStale).toHaveBeenCalled();
      const queued = runs.queue.mock.calls[0]![0];
      expect(queued).toMatchObject({ taskKey: 'audio-bitrate', signature: 'v1', attempt: 1, checkpoint: null });
      expect(queued.notBefore.getTime()).toBeGreaterThanOrEqual(before + 60_000);
      expect(changes.notify).toHaveBeenCalledWith({ type: 'maintenance', ownerId: null, state: true });
    });

    it('leaves a completed or already waiting task alone', async () => {
      const { runner, runs } = setup();
      runs.taskState.mockResolvedValueOnce({ completed: true, active: false, failures: 0 });
      await runner.onApplicationBootstrap();
      runs.taskState.mockResolvedValueOnce({ completed: false, active: true, failures: 0 });
      await runner.onApplicationBootstrap();
      expect(runs.queue).not.toHaveBeenCalled();
    });

    it('records a task finished before the runner existed as completed instead of running it', async () => {
      const { runner, runs } = setup([task({ legacyDone: vi.fn().mockResolvedValue(true) })]);
      await runner.onApplicationBootstrap();
      expect(runs.adopt).toHaveBeenCalledWith('audio-bitrate', 'v1');
      expect(runs.queue).not.toHaveBeenCalled();
    });

    it('continues from the last stopped attempt, and waits for a person after three failures', async () => {
      const { runner, runs } = setup();
      runs.taskState.mockResolvedValueOnce({ completed: false, active: false, failures: 2 });
      runs.lastStopped.mockResolvedValueOnce(run({ status: 'failed', attempt: 2, checkpoint: { afterId: 40 } }));
      await runner.onApplicationBootstrap();
      expect(runs.queue.mock.calls[0]![0]).toMatchObject({ attempt: 3, checkpoint: { afterId: 40 } });

      runs.taskState.mockResolvedValueOnce({ completed: false, active: false, failures: 3 });
      await runner.onApplicationBootstrap();
      expect(runs.queue).toHaveBeenCalledTimes(1);
    });
  });

  describe('a claimed attempt', () => {
    it('runs to completed, tells the task, and reports progress through the row', async () => {
      const onCompleted = vi.fn().mockResolvedValue(undefined);
      const t = task({
        onCompleted,
        run: vi.fn().mockImplementation(async ({ report }) => {
          await report({ done: 1, total: 3 });
          return { done: 3, total: 3, failed: 0 };
        }),
      });
      const { runner, runs, changes } = setup([t]);
      runs.claimNext.mockResolvedValueOnce(run());

      await runner.tick();

      expect(runs.report).toHaveBeenCalledWith(7, expect.any(String), expect.objectContaining({ done: 1, total: 3 }));
      expect(changes.notify).toHaveBeenCalledWith({ type: 'maintenance', ownerId: null, state: false });
      expect(runs.finish).toHaveBeenCalledWith(7, expect.any(String), 'completed', null, expect.objectContaining({ done: 3 }));
      expect(onCompleted).toHaveBeenCalled();
    });

    it('ends failed with items-failed when some items failed, keeping their counts', async () => {
      const { runner, runs } = setup([task({ run: vi.fn().mockResolvedValue({ done: 3, failed: 1, checkpoint: { afterId: 2 } }) })]);
      runs.claimNext.mockResolvedValueOnce(run());
      await runner.tick();
      expect(runs.finish).toHaveBeenCalledWith(
        7,
        expect.any(String),
        'failed',
        'items-failed',
        expect.objectContaining({ checkpoint: { afterId: 2 } }),
      );
    });

    it('ends failed with crashed when the task throws, never completed', async () => {
      const { runner, runs } = setup([task({ run: vi.fn().mockRejectedValue(new Error('disk gone')) })]);
      runs.claimNext.mockResolvedValueOnce(run());
      await runner.tick();
      expect(runs.finish).toHaveBeenCalledWith(7, expect.any(String), 'failed', 'crashed', expect.anything());
    });

    it('stops without writing an ending when the row was taken away (cancelled elsewhere, or swept)', async () => {
      const t = task({
        run: vi.fn().mockImplementation(async ({ report }) => {
          await report({ done: 1 });
          return { done: 1, failed: 0 };
        }),
      });
      const { runner, runs } = setup([t]);
      runs.claimNext.mockResolvedValueOnce(run());
      runs.report.mockResolvedValueOnce(false);
      await runner.tick();
      expect(runs.finish).not.toHaveBeenCalled();
    });

    it('cancels a running attempt: the row ends cancelled and the task sees its signal', async () => {
      let seen: AbortSignal | null = null;
      let release: () => void = () => undefined;
      const t = task({
        run: vi.fn().mockImplementation(async ({ signal }) => {
          seen = signal;
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          return { done: 1, failed: 0 };
        }),
      });
      const { runner, runs } = setup([t]);
      const claimed = run();
      runs.claimNext.mockResolvedValueOnce(claimed);
      const ticking = runner.tick();
      await vi.waitFor(() => expect(seen).not.toBeNull());

      await runner.cancel(claimed);
      expect(runs.cancel).toHaveBeenCalledWith(7);
      expect(seen!.aborted).toBe(true);
      release();
      await ticking;
    });

    it('cancels an attempt left by a server version that no longer has its task', async () => {
      const { runner, runs } = setup([]);
      runs.claimNext.mockResolvedValueOnce(run({ taskKey: 'gone' }));
      await runner.tick();
      expect(runs.finish).toHaveBeenCalledWith(7, expect.any(String), 'cancelled', 'unknown-task', undefined);
    });
  });

  it('sweeps attempts whose heartbeat went silent and tells the Jobs page', async () => {
    const { runner, runs, changes } = setup();
    runs.failStale.mockResolvedValueOnce([run({ status: 'failed', errorCode: 'interrupted' })]);
    await expect(runner.sweep(Date.parse('2026-12-18T10:10:00Z'))).resolves.toBe(1);
    expect(runs.failStale).toHaveBeenCalledWith(new Date('2026-12-18T10:08:30Z'));
    expect(changes.notify).toHaveBeenCalledWith({ type: 'maintenance', ownerId: null, state: true });
  });

  it('queues a swept attempt again from its checkpoint, within the automatic attempts', async () => {
    const { runner, runs } = setup();
    runs.failStale.mockResolvedValueOnce([run({ status: 'failed', errorCode: 'interrupted' })]);
    runs.taskState.mockResolvedValueOnce({ completed: false, active: false, failures: 1 });
    runs.lastStopped.mockResolvedValueOnce(run({ status: 'failed', attempt: 1, checkpoint: { afterId: 12 } }));
    await runner.sweep();
    expect(runs.queue.mock.calls[0]![0]).toMatchObject({ taskKey: 'audio-bitrate', attempt: 2, checkpoint: { afterId: 12 } });
  });

  it('on shutdown, ends a run still busy after the wait as cancelled with its last progress', async () => {
    vi.useFakeTimers();
    try {
      const t = task({
        run: vi.fn().mockImplementation(async ({ report }) => {
          await report({ done: 5, checkpoint: { afterId: 5 } });
          return new Promise(() => undefined);
        }),
      });
      const { runner, runs } = setup([t]);
      runs.claimNext.mockResolvedValueOnce(run());
      void runner.tick();
      await vi.waitFor(() => expect(runs.report).toHaveBeenCalled());

      const stopping = runner.onModuleDestroy();
      await vi.advanceTimersByTimeAsync(10_000);
      await stopping;
      expect(runs.finish).toHaveBeenCalledWith(
        7,
        expect.any(String),
        'cancelled',
        'shutdown',
        expect.objectContaining({ done: 5, checkpoint: { afterId: 5 } }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not start a run claimed while the server was stopping', async () => {
    const { runner, runs } = setup();
    runs.claimNext.mockImplementationOnce(async () => {
      await runner.onModuleDestroy();
      return run();
    });
    await runner.tick();
    expect(runs.finish).toHaveBeenCalledWith(7, expect.any(String), 'cancelled', 'shutdown', undefined);
  });

  it('claims one run at a time even when a claim is slow', async () => {
    const { runner, runs } = setup();
    let answer: (value: null) => void = () => undefined;
    runs.claimNext.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const first = runner.tick();
    await runner.tick();
    answer(null);
    await first;
    expect(runs.claimNext).toHaveBeenCalledTimes(1);
  });

  it('keeps a run completed when recording it for older servers fails', async () => {
    const { runner, runs } = setup([task({ onCompleted: vi.fn().mockRejectedValue(new Error('settings down')) })]);
    runs.claimNext.mockResolvedValueOnce(run());
    await runner.tick();
    expect(runs.finish).toHaveBeenCalledTimes(1);
    expect(runs.finish).toHaveBeenCalledWith(7, expect.any(String), 'completed', null, expect.anything());
  });

  it('retries a failed attempt as the next one, from its checkpoint, and takes the old one out of Failed', async () => {
    const { runner, runs } = setup();
    const failed = run({ status: 'failed', attempt: 2, checkpoint: { afterId: 9 } });
    await expect(runner.retry(failed)).resolves.not.toBeNull();
    expect(runs.queue.mock.calls[0]![0]).toMatchObject({ attempt: 3, checkpoint: { afterId: 9 } });
    expect(runs.dismiss).toHaveBeenCalledWith(7);
  });

  it('refuses a retry once the task completed meanwhile', async () => {
    const { runner, runs } = setup();
    runs.taskState.mockResolvedValueOnce({ completed: true, active: false, failures: 1 });
    await expect(runner.retry(run({ status: 'failed' }))).resolves.toBeNull();
    expect(runs.queue).not.toHaveBeenCalled();
  });
});
