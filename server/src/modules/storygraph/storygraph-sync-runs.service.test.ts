import { StorygraphSyncRunsService, STORYGRAPH_RUN_STALE_MS } from './storygraph-sync-runs.service';

const NOW = Date.parse('2026-12-17T12:00:00.000Z');
const run = { id: 5, userId: 7 };

function makeService() {
  const repo = {
    start: vi.fn(() => Promise.resolve({ run: { ...run, status: 'running' }, joined: false })),
    progress: vi.fn(() => Promise.resolve()),
    finish: vi.fn(() => Promise.resolve({ ...run, status: 'completed' })),
    pause: vi.fn(() => Promise.resolve({ ...run, status: 'paused' })),
    pauseRun: vi.fn(() => Promise.resolve({ ...run, status: 'paused' } as unknown)),
    cancelUnfinished: vi.fn(() => Promise.resolve({ ...run, status: 'cancelled' } as unknown)),
    pausedRuns: vi.fn(() => Promise.resolve([run])),
    cancelPaused: vi.fn(() => Promise.resolve({ ...run, status: 'cancelled' })),
    findByIds: vi.fn(() => Promise.resolve([])),
    dismiss: vi.fn(() => Promise.resolve({ ...run, status: 'failed' })),
    failStale: vi.fn<(before: Date, live: readonly number[]) => Promise<Array<{ id: number; userId: number }>>>(() => Promise.resolve([])),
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
    await service.pauseRun(run, new Date(NOW + 30 * 60_000), { synced: 1, skipped: 0, failed: 0 });
    await service.start(7, 'retry', 11);
    await service.finish(run, 'completed', null, { synced: 4, skipped: 0, failed: 0 });

    expect(repo.pauseRun).toHaveBeenCalledWith(5, new Date(NOW + 30 * 60_000), { synced: 1, skipped: 0, failed: 0 });
    expect(repo.finish).toHaveBeenCalledWith(5, 'completed', null, { synced: 4, skipped: 0, failed: 0 });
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
    await service.cancelPaused(run, 'not-connected');
    expect(repo.cancelPaused).toHaveBeenCalledWith(5, 'not-connected');
    expect(changes.notify).toHaveBeenCalledWith({ type: 'storygraph-sync', ownerId: 7, state: true });
  });

  it('fails every running row at boot, since no pass survives a restart', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const { service, repo, changes } = makeService();
    repo.failStale.mockResolvedValueOnce([run]);

    await service.onModuleInit();

    expect(repo.failStale).toHaveBeenCalledWith(new Date(NOW), []);
    expect(changes.notify).toHaveBeenCalledWith({ type: 'storygraph-sync', ownerId: 7, state: true });
    service.onModuleDestroy();
  });

  it('sweeps every five minutes for silent runs, sparing the ones a live pass drives', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const { service, repo } = makeService();
    service.trackLiveRuns(() => [5]);
    await service.onModuleInit();

    await vi.advanceTimersByTimeAsync(5 * 60_000);

    expect(repo.failStale).toHaveBeenLastCalledWith(new Date(NOW + 5 * 60_000 - STORYGRAPH_RUN_STALE_MS), [5]);
    service.onModuleDestroy();
  });

  it('stays quiet when a pass pauses a run that already ended', async () => {
    const { service, repo, changes } = makeService();
    repo.pauseRun.mockResolvedValue(null);
    await service.pauseRun(run, new Date(NOW), { synced: 0, skipped: 0, failed: 0 });
    expect(changes.notify).not.toHaveBeenCalled();
  });

  it('answers a cancel with the row as it stands when the run already ended', async () => {
    const { service, repo, changes } = makeService();
    repo.cancelUnfinished.mockResolvedValue(null);
    repo.findByIds.mockResolvedValue([{ ...run, status: 'completed' }] as never);

    expect(await service.cancelUnfinished({ id: 5 })).toMatchObject({ status: 'completed' });
    expect(changes.notify).not.toHaveBeenCalled();
  });

  it('keeps sweeping after a database error', async () => {
    const { service, repo } = makeService();
    repo.failStale.mockRejectedValueOnce(new Error('connection reset'));
    expect(await service.sweep(NOW)).toBe(0);
    repo.failStale.mockResolvedValueOnce([run]);
    expect(await service.sweep(NOW)).toBe(1);
  });
});
