import { Permission } from '@bookorbit/types';

import type { StateRefreshPageRow } from './read-along-state-refreshes.repository';
import { ReadAlongStatesJobSource } from './read-along-states-job-source';

function run(overrides: Partial<StateRefreshPageRow> = {}): StateRefreshPageRow {
  return {
    id: 5,
    status: 'running',
    trigger: 'schedule',
    pairs: null,
    suggestions: null,
    built: null,
    errorCode: null,
    error: null,
    createdAt: new Date('2026-12-10T10:00:00Z'),
    startedAt: new Date('2026-12-10T10:00:01Z'),
    finishedAt: null,
    dismissedAt: null,
    key: { prefix: [0, 0], suffix: [1], id: 5 },
    ...overrides,
  };
}

function makeSource(rows: StateRefreshPageRow[]) {
  const runs = {
    pageForJobs: vi.fn(() => Promise.resolve(rows)),
    countForJobs: vi.fn(() => Promise.resolve({ running: 1, queued: 1, failed: 2 })),
    findByIds: vi.fn(() => Promise.resolve(rows)),
  };
  const states = { retry: vi.fn((id: number) => Promise.resolve(run({ id, status: 'failed', dismissedAt: new Date() }))) };
  const registry = { register: vi.fn() };
  const source = new ReadAlongStatesJobSource(registry as never, runs as never, states as never);
  return { source, runs, states, registry };
}

const user = (permissions: Permission[], id = 7) => ({ id, active: true, isSuperuser: false, permissions }) as never;
const manager = { user: user([Permission.ManageAppSettings]), access: { own: false, all: true } };
const reader = { user: user([Permission.BookRequestAccess], 8), access: { own: false, all: false } };
const QUERY = { view: 'queue' as const, owner: null, cutoffAt: new Date(0), after: null, typeIndex: 14, limit: 51 };
const listed = (row: StateRefreshPageRow) => ({ nativeId: String(row.id), key: row.key, run: row, item: {} as never });

describe('ReadAlongStatesJobSource', () => {
  it('registers itself and is seen by those who manage the server, as ownerless work; making read-alongs alone never opens the Everyone view', () => {
    const { source, registry } = makeSource([]);
    source.onModuleInit();
    expect(registry.register).toHaveBeenCalledWith(source);
    expect(source.access(user([Permission.LibraryGenerateReadAloud]))).toEqual({ own: false, all: false });
    expect(source.access(user([Permission.ManageAppSettings]))).toEqual({ own: false, all: true });
    expect(source.access(user([Permission.BookRequestAccess]))).toEqual({ own: false, all: false });
  });

  it('lists each state of a refresh, with what asked for it', async () => {
    const { source } = makeSource([
      run(),
      run({ id: 6, status: 'queued', trigger: 'pair-write', startedAt: null }),
      run({ id: 7, status: 'completed', pairs: 4, finishedAt: new Date('2026-12-10T10:00:09Z') }),
      run({ id: 8, status: 'failed', errorCode: 'interrupted', finishedAt: new Date('2026-12-10T10:00:09Z') }),
    ]);
    const items = (await source.list(QUERY)).map((row) => row.item);
    expect(items[0]).toMatchObject({ kind: 'schedule', status: 'running', finishedAt: null, requester: null });
    expect(items[1]).toMatchObject({ kind: 'pair-write', status: 'queued', startedAt: null });
    expect(items[2]).toMatchObject({ status: 'completed', reason: null, finishedAt: '2026-12-10T10:00:09.000Z' });
    expect(items[3]).toMatchObject({ status: 'failed', reason: 'interrupted' });
  });

  it('shows nothing in a read of one account own rows', async () => {
    const { source, runs } = makeSource([run()]);
    expect(await source.list({ ...QUERY, owner: { id: 7, ownerless: false } })).toEqual([]);
    expect(await source.counts({ owner: { id: 7, ownerless: false }, cutoffAt: new Date(0) })).toMatchObject({ queue: 0 });
    expect(runs.pageForJobs).not.toHaveBeenCalled();
    expect(await source.counts({ owner: { id: 7, ownerless: true }, cutoffAt: new Date(0) })).toEqual({
      queue: 2,
      needsYou: 0,
      failed: 2,
      running: 1,
      queued: 1,
      paused: 0,
    });
  });

  it('offers retry on a failed refresh not retried yet, to those who see refreshes', () => {
    const { source } = makeSource([]);
    expect(source.actions(listed(run({ status: 'failed' })), manager).actions).toEqual(['retry']);
    expect(source.actions(listed(run({ status: 'failed', dismissedAt: new Date() })), manager).actions).toEqual([]);
    expect(source.actions(listed(run()), manager).actions).toEqual([]);
    expect(source.actions(listed(run({ status: 'failed' })), reader).actions).toEqual([]);
  });

  it('retries through the service, skips what cannot be retried and hides refreshes from others', async () => {
    const failed = makeSource([run({ status: 'failed' })]);
    expect(await failed.source.act('retry', ['5'], reader)).toEqual([{ id: '5', outcome: 'not-found', status: null }]);
    expect(await failed.source.act('retry', ['5'], manager)).toEqual([{ id: '5', outcome: 'done', status: 'failed' }]);
    expect(failed.states.retry).toHaveBeenCalledWith(5);
    expect(await failed.source.act('cancel', ['5'], manager)).toEqual([{ id: '5', outcome: 'skipped', status: 'failed' }]);
    failed.states.retry.mockRejectedValueOnce(new Error('db down'));
    expect(await failed.source.act('retry', ['5'], manager)).toEqual([{ id: '5', outcome: 'error', status: 'failed' }]);
    const running = makeSource([run()]);
    expect(await running.source.act('retry', ['5'], manager)).toEqual([{ id: '5', outcome: 'skipped', status: 'running' }]);
  });
});
