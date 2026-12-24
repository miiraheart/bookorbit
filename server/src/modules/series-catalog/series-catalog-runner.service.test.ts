import type { SeriesCatalogRunRow } from '../../db/schema';
import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { isBackgroundWork } from '../../common/provider-pace/pace-lane';
import { SERIES_CATALOG_DAILY_CALLS, SeriesCatalogRunner } from './series-catalog-runner.service';

const NOW = new Date('2026-12-18T12:00:00Z');

/** Runs kept in memory with the same rules as the table: one queued per scope, claim, pause, finish, cancel. */
function fakeRuns() {
  const rows: SeriesCatalogRunRow[] = [];
  let nextId = 1;
  const row = (scope: 'sweep' | 'series', seriesId: number | null): SeriesCatalogRunRow =>
    ({
      id: nextId++,
      ownerUserId: null,
      scope,
      seriesId,
      status: 'queued',
      done: 0,
      total: 0,
      failedCount: 0,
      needsYouCount: 0,
      calls: 0,
      errorCode: null,
      pausedUntil: null,
      createdAt: NOW,
      startedAt: null,
      heartbeatAt: null,
      finishedAt: null,
      dismissedAt: null,
    }) as SeriesCatalogRunRow;
  return {
    rows,
    enqueue: vi.fn((scope: 'sweep' | 'series', seriesId: number | null) => {
      const waiting = rows.find((r) => r.scope === scope && r.seriesId === seriesId && r.status === 'queued');
      if (waiting) return Promise.resolve(waiting);
      const created = row(scope, seriesId);
      rows.push(created);
      return Promise.resolve(created);
    }),
    hasOpenRun: vi.fn((scope: string) => Promise.resolve(rows.some((r) => r.scope === scope && ['queued', 'running', 'paused'].includes(r.status)))),
    claimNext: vi.fn((now: Date) => {
      const next = rows.find((r) => r.status === 'queued' || (r.status === 'paused' && r.pausedUntil! <= now));
      if (!next) return Promise.resolve(null);
      Object.assign(next, { status: 'running', startedAt: next.startedAt ?? now, heartbeatAt: now, pausedUntil: null });
      return Promise.resolve({ ...next });
    }),
    progress: vi.fn((id: number, c: { done: number; total: number; failed: number; needsYou: number; calls: number }) => {
      const r = rows.find((x) => x.id === id)!;
      if (r.status === 'running')
        Object.assign(r, { done: c.done, total: c.total, failedCount: c.failed, needsYouCount: c.needsYou, calls: c.calls });
      return Promise.resolve();
    }),
    pause: vi.fn((id: number, until: Date, errorCode: string) => {
      Object.assign(
        rows.find((x) => x.id === id)!,
        { status: 'paused', pausedUntil: until, errorCode },
      );
      return Promise.resolve();
    }),
    finish: vi.fn((id: number, status: string, errorCode: string | null) => {
      const r = rows.find((x) => x.id === id)!;
      if (r.status !== 'running') return Promise.resolve(false);
      Object.assign(r, { status, errorCode, finishedAt: NOW });
      return Promise.resolve(true);
    }),
    status: vi.fn((id: number) => Promise.resolve(rows.find((x) => x.id === id)?.status ?? null)),
    failStale: vi.fn(() => Promise.resolve([])),
    sweepCallsSince: vi.fn(() => Promise.resolve(0)),
  };
}

function setup(options: { due?: number[]; key?: string | null } = {}) {
  const runs = fakeRuns();
  const repo = { dueSeriesIds: vi.fn((_now: Date, limit: number) => Promise.resolve((options.due ?? [1, 2, 3]).slice(0, limit))) };
  const lanes: boolean[] = [];
  const catalog = {
    hardcoverKey: vi.fn().mockResolvedValue(options.key === undefined ? 'key' : options.key),
    readSeries: vi.fn((seriesId: number) => {
      lanes.push(isBackgroundWork());
      return Promise.resolve({ state: seriesId === 2 ? 'ambiguous' : 'linked', calls: 2, errorCode: null });
    }),
  };
  const changes = { notify: vi.fn() };
  const runner = new SeriesCatalogRunner(runs as never, repo as never, catalog as never, changes as never);
  runner.now = () => NOW;
  return { runner, runs, repo, catalog, changes, lanes };
}

describe('SeriesCatalogRunner', () => {
  it('adds one sweep when series are due, reads each in the background lane and completes with its counts', async () => {
    const { runner, runs, changes, lanes } = setup();

    await runner.tick();

    expect(runs.rows).toHaveLength(1);
    expect(runs.rows[0]).toMatchObject({ scope: 'sweep', status: 'completed', done: 3, total: 3, needsYouCount: 1, calls: 6 });
    expect(lanes).toEqual([true, true, true]);
    expect(changes.notify).toHaveBeenCalledWith({ type: 'series-catalog', ownerId: null, state: true });
  });

  it('adds no run at all when nothing is due or Hardcover has no key', async () => {
    const idle = setup({ due: [] });
    await idle.runner.tick();
    expect(idle.runs.rows).toEqual([]);

    const keyless = setup({ key: null });
    await keyless.runner.tick();
    expect(keyless.runs.rows).toEqual([]);
  });

  it('pauses on a request to slow down and takes up the same run once the pause is over', async () => {
    const { runner, runs, catalog } = setup();
    catalog.readSeries.mockResolvedValueOnce({ state: 'linked', calls: 2, errorCode: null }).mockRejectedValueOnce(new ProviderThrottleError(30));

    await runner.tick();
    expect(runs.rows[0]).toMatchObject({ status: 'paused', errorCode: 'provider_throttled', done: 1, pausedUntil: new Date(NOW.getTime() + 30_000) });

    runner.now = () => new Date(NOW.getTime() + 31_000);
    await runner.tick();
    expect(runs.rows).toHaveLength(1);
    expect(runs.rows[0]).toMatchObject({ status: 'completed' });
  });

  it('stops a run cancelled from the Jobs page between two series, and the cancel stands', async () => {
    const { runner, runs, catalog } = setup();
    catalog.readSeries.mockImplementationOnce(() => {
      runs.rows[0]!.status = 'cancelled';
      return Promise.resolve({ state: 'linked', calls: 2, errorCode: null });
    });

    await runner.tick();

    expect(runs.rows[0]).toMatchObject({ status: 'cancelled' });
    expect(catalog.readSeries).toHaveBeenCalledTimes(1);
  });

  it('ends a run failed, never completed, when something breaks', async () => {
    const { runner, runs, catalog } = setup();
    catalog.readSeries.mockRejectedValueOnce(new Error('connection reset'));

    await runner.tick();

    expect(runs.rows[0]).toMatchObject({ status: 'failed', errorCode: 'unexpected' });
  });

  it('waits for the next day once the sweep has used its share of the allowance', async () => {
    const { runner, runs, catalog } = setup();
    runs.sweepCallsSince.mockResolvedValue(SERIES_CATALOG_DAILY_CALLS);

    await runner.tick();

    expect(catalog.readSeries).not.toHaveBeenCalled();
    expect(runs.rows[0]).toMatchObject({ status: 'paused', errorCode: 'daily_budget', pausedUntil: new Date('2026-12-19T00:00:00Z') });
  });

  it('waits a day, asking no more series, once Hardcover refuses the key', async () => {
    const { runner, runs, catalog } = setup();
    catalog.readSeries.mockResolvedValue({ state: 'failed', calls: 1, errorCode: 'provider_disabled' } as never);

    await runner.tick();

    expect(catalog.readSeries).toHaveBeenCalledTimes(1);
    expect(runs.rows[0]).toMatchObject({ status: 'paused', errorCode: 'provider_disabled', pausedUntil: new Date('2026-12-19T00:00:00Z') });
  });

  it('reads one series when that is what the run asks for', async () => {
    const { runner, runs, catalog } = setup({ due: [] });
    await runs.enqueue('series', 7367);

    await runner.tick();

    expect(catalog.readSeries).toHaveBeenCalledWith(7367, 'key', NOW);
    expect(runs.rows[0]).toMatchObject({ scope: 'series', status: 'completed', done: 1 });
  });

  it('ends a run failed when Hardcover loses its key', async () => {
    const { runner, runs, catalog } = setup({ due: [] });
    await runs.enqueue('series', 7367);
    catalog.hardcoverKey.mockResolvedValue(null);

    await runner.tick();

    expect(runs.rows[0]).toMatchObject({ status: 'failed', errorCode: 'provider_disabled' });
  });
});
