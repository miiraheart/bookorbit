import { BadRequestException, ConflictException } from '@nestjs/common';

import type { RequestIndexerPluginRun } from '../../../../db/schema';
import { PluginRunFailure } from './plugin-replace.service';
import type { NewPluginRun, PluginRunEnding } from './plugin-runs.repository';
import { PLUGIN_RUN_STALE_MS, PluginRunsService } from './plugin-runs.service';

/** The repository's guarded moves, kept in memory, so every state a run passes through can be read back. */
function memoryRuns() {
  const rows = new Map<number, RequestIndexerPluginRun>();
  const history: Array<[number, string]> = [];
  let next = 1;
  const move = (id: number, from: string[], change: Partial<RequestIndexerPluginRun>) => {
    const row = rows.get(id);
    if (!row || !from.includes(row.status)) return null;
    const moved = { ...row, ...change };
    rows.set(id, moved);
    if (change.status) history.push([id, change.status]);
    return moved;
  };
  return {
    rows,
    history,
    enqueue: vi.fn((values: NewPluginRun) => {
      const row = {
        id: next++,
        label: null,
        fromVersion: null,
        toVersion: null,
        sourceSha256: null,
        requestedByUserId: null,
        ...values,
        status: 'queued',
        errorCode: null,
        createdAt: new Date(),
        startedAt: null,
        finishedAt: null,
        dismissedAt: null,
      } as RequestIndexerPluginRun;
      rows.set(row.id, row);
      history.push([row.id, 'queued']);
      return Promise.resolve(row);
    }),
    start: vi.fn((id: number) => Promise.resolve(move(id, ['queued'], { status: 'running', startedAt: new Date() }))),
    finish: vi.fn((id: number, status: 'completed' | 'failed' | 'cancelled', ending: PluginRunEnding = {}) =>
      Promise.resolve(move(id, ['queued', 'running'], { ...ending, status, finishedAt: new Date() })),
    ),
    cancelQueued: vi.fn((id: number) => Promise.resolve(move(id, ['queued'], { status: 'cancelled', finishedAt: new Date() }))),
    dismiss: vi.fn((id: number) => Promise.resolve(rows.get(id)?.dismissedAt ? null : move(id, ['failed'], { dismissedAt: new Date() }))),
    interruptAll: vi.fn(() => {
      const cut: RequestIndexerPluginRun[] = [];
      for (const row of rows.values()) {
        const moved = move(row.id, ['queued', 'running'], { status: 'failed', errorCode: 'interrupted', finishedAt: new Date() });
        if (moved) cut.push(moved);
      }
      return Promise.resolve(cut);
    }),
    failStale: vi.fn((before: Date, live: readonly number[]) => {
      const cut: RequestIndexerPluginRun[] = [];
      for (const row of rows.values()) {
        if (row.status !== 'running' || live.includes(row.id) || (row.startedAt && row.startedAt >= before)) continue;
        cut.push(move(row.id, ['running'], { status: 'failed', errorCode: 'interrupted', finishedAt: new Date() })!);
      }
      return Promise.resolve(cut);
    }),
    findByIds: vi.fn((ids: readonly number[]) =>
      Promise.resolve(ids.map((id) => rows.get(id)).filter((row): row is RequestIndexerPluginRun => !!row)),
    ),
  };
}

const request: NewPluginRun = { kind: 'install', pluginType: 'example-tracker', directory: 'example-tracker', requestedByUserId: 4 };

describe('PluginRunsService', () => {
  let repo: ReturnType<typeof memoryRuns>;
  let changes: { notify: ReturnType<typeof vi.fn> };
  let backups: { recover: ReturnType<typeof vi.fn> };
  let service: PluginRunsService;

  beforeEach(() => {
    repo = memoryRuns();
    changes = { notify: vi.fn() };
    backups = { recover: vi.fn().mockResolvedValue(0) };
    service = new PluginRunsService(repo as never, backups as never, changes as never);
  });

  afterEach(() => service.onModuleDestroy());

  it('moves a run from queued to running to completed, telling the Jobs page each time', async () => {
    const { run, result } = await service.execute(request, () => Promise.resolve({ result: 'done', ending: { fromVersion: '1.0.0' } }));

    expect(result).toBe('done');
    expect(run).toMatchObject({ status: 'completed', fromVersion: '1.0.0' });
    expect(repo.history).toEqual([
      [1, 'queued'],
      [1, 'running'],
      [1, 'completed'],
    ]);
    expect(changes.notify).toHaveBeenCalledTimes(3);
    expect(changes.notify).toHaveBeenCalledWith({ type: 'indexer-plugin', ownerId: 4, state: true });
  });

  it('fails a run with the stable word its failure carries, and still answers the caller', async () => {
    await expect(service.execute(request, () => Promise.reject(new PluginRunFailure('load-failed', 'broken on import')))).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(repo.rows.get(1)).toMatchObject({ status: 'failed', errorCode: 'load-failed' });
  });

  it('calls anything else plainly failed, never completed', async () => {
    await expect(service.execute(request, () => Promise.reject(new Error('disk full')))).rejects.toThrow('disk full');

    expect(repo.rows.get(1)).toMatchObject({ status: 'failed', errorCode: 'failed' });
  });

  it('ends a run cancelled when its work found nothing left to do', async () => {
    await service.execute(request, () => Promise.resolve({ result: null, cancelled: true }));

    expect(repo.rows.get(1)?.status).toBe('cancelled');
  });

  /** One plugin file changes at a time: the second run waits as queued, and can be cancelled while it does. */
  it('holds a second run queued behind the first, and drops it when it is cancelled while waiting', async () => {
    let release!: () => void;
    const first = service.execute(request, () => new Promise((resolve) => (release = () => resolve({ result: 'first' }))));
    await vi.waitFor(() => expect(repo.rows.get(1)?.status).toBe('running'));

    const second = service.execute({ ...request, kind: 'restore' }, () => Promise.resolve({ result: 'second' }));
    await vi.waitFor(() => expect(repo.rows.get(2)?.status).toBe('queued'));
    await service.cancel(repo.rows.get(2)!);
    release();

    await expect(first).resolves.toMatchObject({ result: 'first' });
    await expect(second).rejects.toBeInstanceOf(ConflictException);
    expect(repo.rows.get(2)?.status).toBe('cancelled');
  });

  it('fails at boot every run a restart cut off, and keeps a backup the crash left parked', async () => {
    await repo.enqueue(request);
    await repo.start(1);
    await repo.enqueue(request);

    await service.onModuleInit();

    expect(repo.rows.get(1)).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
    expect(repo.rows.get(2)).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
    expect(backups.recover).toHaveBeenCalled();
  });

  it('sweeps a running row nothing drives, and spares the one in progress', async () => {
    await repo.enqueue(request);
    await repo.start(1);
    repo.rows.set(1, { ...repo.rows.get(1)!, startedAt: new Date(Date.now() - PLUGIN_RUN_STALE_MS - 1000) });
    let release!: () => void;
    const working = service.execute(request, () => new Promise((resolve) => (release = () => resolve({ result: null }))));
    await vi.waitFor(() => expect(repo.rows.get(2)?.status).toBe('running'));
    repo.rows.set(2, { ...repo.rows.get(2)!, startedAt: new Date(Date.now() - PLUGIN_RUN_STALE_MS - 1000) });

    await expect(service.sweep()).resolves.toBe(1);

    expect(repo.rows.get(1)).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
    expect(repo.rows.get(2)?.status).toBe('running');
    release();
    await working;
  });

  it('records a run that could not start as failed, with its reason', async () => {
    await service.recordFailure({ ...request, kind: 'auto-update', requestedByUserId: null }, 'check-failed');

    expect(repo.rows.get(1)).toMatchObject({ status: 'failed', errorCode: 'check-failed', kind: 'auto-update' });
    expect(changes.notify).toHaveBeenCalledWith({ type: 'indexer-plugin', ownerId: null, state: true });
  });

  it('lets a failed run be dismissed once', async () => {
    await service.recordFailure(request, 'fetch-failed');

    await expect(service.dismiss(repo.rows.get(1)!)).resolves.toMatchObject({ dismissedAt: expect.any(Date) });
    await expect(service.dismiss(repo.rows.get(1)!)).resolves.toBeNull();
  });
});
