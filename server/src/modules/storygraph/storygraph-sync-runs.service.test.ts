import { StorygraphSyncRunsService, STORYGRAPH_RUN_STALE_MS } from './storygraph-sync-runs.service';

const NOW = Date.parse('2026-12-17T12:00:00.000Z');
const run = { id: 5, userId: 7 };

function makeService() {
  const repo = {
    start: vi.fn(() => Promise.resolve({ run: { ...run, status: 'running' }, joined: false })),
    progress: vi.fn(() => Promise.resolve()),
    finish: vi.fn(() => Promise.resolve({ ...run, status: 'completed' })),
    pause: vi.fn(() => Promise.resolve({ ...run, status: 'paused' })),
    pausedUserIds: vi.fn(() => Promise.resolve([7])),
    cancelPaused: vi.fn(() => Promise.resolve({ ...run, status: 'cancelled' })),
    findByIds: vi.fn(() => Promise.resolve([])),
    dismiss: vi.fn(() => Promise.resolve({ ...run, status: 'failed' })),
    failStale: vi.fn(() => Promise.resolve([] as Array<{ id: number; userId: number }>)),
  };
  const changes = { notify: vi.fn() };
  const service = new StorygraphSyncRunsService(repo as never, changes as never);
  return { service, repo, changes };
}

describe('StorygraphSyncRunsService', () => {
  afterEach(() => vi.useRealTimers());

  it('walks a run through running, paused, running again and completed, telling the Jobs page each time', async () => {
    const { service, repo, changes } = makeService();

    await service.start(7, 'manual', 12);
    await service.progress(run, { synced: 1, skipped: 0, failed: 0 });
    await service.pause(7, new Date(NOW + 30 * 60_000), { synced: 1, skipped: 0, failed: 0 });
    await service.start(7, 'retry', 11);
    await service.finish(run, 'completed');

    expect(repo.pause).toHaveBeenCalledWith(7, new Date(NOW + 30 * 60_000), { synced: 1, skipped: 0, failed: 0 });
    expect(repo.finish).toHaveBeenCalledWith(5, 'completed', null);
    expect(changes.notify.mock.calls.map(([change]) => change)).toEqual([
      { type: 'storygraph-sync', ownerId: 7, state: true },
      { type: 'storygraph-sync', ownerId: 7, state: false },
      { type: 'storygraph-sync', ownerId: 7, state: true },
      { type: 'storygraph-sync', ownerId: 7, state: true },
      { type: 'storygraph-sync', ownerId: 7, state: true },
    ]);
  });

  it('does not announce a run it only joined', async () => {
    const { service, repo, changes } = makeService();
    repo.start.mockResolvedValue({ run: { ...run, status: 'running' }, joined: true });

    await service.start(7, 'manual', 12);

    expect(changes.notify).not.toHaveBeenCalled();
  });

  it('stays quiet when a finish finds the run already ended', async () => {
    const { service, repo, changes } = makeService();
    repo.finish.mockResolvedValue(null as never);

    await service.finish(run, 'cancelled');

    expect(changes.notify).not.toHaveBeenCalled();
  });

  it('cancels a paused run with its reason', async () => {
    const { service, repo, changes } = makeService();
    await service.cancelPaused(7, 'not-connected');
    expect(repo.cancelPaused).toHaveBeenCalledWith(7, 'not-connected');
    expect(changes.notify).toHaveBeenCalledWith({ type: 'storygraph-sync', ownerId: 7, state: true });
  });

  it('marks runs that stopped reporting as failed, at boot and on every sweep', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const { service, repo, changes } = makeService();
    repo.failStale.mockResolvedValueOnce([run]);

    await service.onModuleInit();

    expect(repo.failStale).toHaveBeenCalledWith(new Date(NOW - STORYGRAPH_RUN_STALE_MS));
    expect(changes.notify).toHaveBeenCalledWith({ type: 'storygraph-sync', ownerId: 7, state: true });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(repo.failStale).toHaveBeenCalledTimes(2);
    service.onModuleDestroy();
  });

  it('keeps sweeping after a database error', async () => {
    const { service, repo } = makeService();
    repo.failStale.mockRejectedValueOnce(new Error('connection reset'));
    expect(await service.sweep(NOW)).toBe(0);
    repo.failStale.mockResolvedValueOnce([run]);
    expect(await service.sweep(NOW)).toBe(1);
  });
});
