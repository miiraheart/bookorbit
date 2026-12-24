import { DISCOVER_RUN_STALE_MS, DiscoverRefreshRunsService } from './discover-refresh-runs.service';

const NOW = Date.parse('2026-12-18T03:30:00.000Z');
const run = { id: 9, requestedBy: null, kind: 'nightly', status: 'running' };
const counts = { requests: 4, feedsOk: 3, feedsFailed: 1 };

function makeService() {
  const repo = {
    start: vi.fn(() => Promise.resolve(run)),
    progress: vi.fn(() => Promise.resolve()),
    finish: vi.fn(() => Promise.resolve({ ...run, status: 'completed' } as unknown)),
    failStale: vi.fn<(before: Date, live: readonly number[]) => Promise<Array<{ id: number; requestedBy: number | null }>>>(() =>
      Promise.resolve([]),
    ),
    findByIds: vi.fn(() => Promise.resolve([])),
    dismiss: vi.fn(() => Promise.resolve({ ...run, status: 'failed' })),
  };
  const changes = { notify: vi.fn() };
  return { service: new DiscoverRefreshRunsService(repo as never, changes as never), repo, changes };
}

describe('DiscoverRefreshRunsService', () => {
  afterEach(() => vi.useRealTimers());

  it('walks a pass through running and an end, telling the Jobs page of each state and of progress', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const { service, repo, changes } = makeService();

    const record = await service.begin('nightly', null);
    await record.report(counts);
    vi.setSystemTime(NOW + 2_000);
    await record.report(counts);
    await record.end('failed', counts, { code: 'challenge', error: 'bot challenge on /charts' });

    expect(repo.start).toHaveBeenCalledWith('nightly', null, null);
    expect(repo.progress).toHaveBeenCalledTimes(1);
    expect(repo.finish).toHaveBeenCalledWith(9, 'failed', counts, { code: 'challenge', error: 'bot challenge on /charts' });
    expect(changes.notify.mock.calls.map(([change]) => change)).toEqual([
      { type: 'discover-refresh', ownerId: null, state: true },
      { type: 'discover-refresh', ownerId: null, state: false },
      { type: 'discover-refresh', ownerId: null, state: true },
    ]);
  });

  it('fails every running row at boot, and later spares the pass that is still reading', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const { service, repo } = makeService();
    await service.onModuleInit();
    expect(repo.failStale).toHaveBeenCalledWith(new Date(NOW), []);

    await service.begin('slow', null);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(repo.failStale).toHaveBeenLastCalledWith(new Date(NOW + 5 * 60_000 - DISCOVER_RUN_STALE_MS), [9]);
    service.onModuleDestroy();
  });

  it('spares a run from the sweep until its end is written', async () => {
    const { service, repo } = makeService();
    let written!: () => void;
    repo.finish.mockReturnValueOnce(new Promise((resolve) => (written = () => resolve({ ...run, status: 'completed' }))));
    const record = await service.begin('nightly', null);
    const ending = record.end('completed', counts, null);
    await service.sweep(NOW);
    expect(repo.failStale).toHaveBeenLastCalledWith(expect.any(Date), [9]);
    written();
    await ending;
    await service.sweep(NOW);
    expect(repo.failStale).toHaveBeenLastCalledWith(expect.any(Date), []);
  });

  it('stays quiet when an end finds the run already ended by the sweep', async () => {
    const { service, repo, changes } = makeService();
    repo.finish.mockResolvedValue(null);
    await service.finish(run, 'completed', counts);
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
