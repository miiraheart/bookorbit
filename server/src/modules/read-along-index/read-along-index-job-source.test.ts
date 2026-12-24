import { Permission } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { ReadAlongIndexJobSource } from './read-along-index-job-source';
import type { ReadAlongIndexRunsRepository } from './read-along-index-runs.repository';
import type { ReadAlongIndexService } from './read-along-index.service';

const admin = { id: 1, active: true, isSuperuser: false, permissions: [Permission.ManageAppSettings] } as unknown as RequestUser;
const reader = { id: 2, active: true, isSuperuser: false, permissions: [Permission.LibraryGenerateReadAloud] } as unknown as RequestUser;
const created = new Date('2026-12-18T10:00:00.000Z');

function run(id: number, status: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    trigger: 'boot',
    requestedBy: null,
    status,
    report: {},
    errorCode: null,
    createdAt: created,
    startedAt: status === 'queued' ? null : created,
    heartbeatAt: null,
    finishedAt: ['completed', 'failed', 'cancelled'].includes(status) ? created : null,
    dismissedAt: null,
    key: { prefix: [0, 0], suffix: [1], id },
    needsYou: false,
    ...extra,
  };
}

function setup(rows: ReturnType<typeof run>[]) {
  const repo = {
    pageForJobs: vi.fn(() => Promise.resolve(rows)),
    countForJobs: vi.fn(() => Promise.resolve({ running: 1, queued: 1, failed: 2, needsYou: 1 })),
    needsYou: vi.fn((id: number) => Promise.resolve(rows.find((row) => row.id === id)?.needsYou === true)),
    findByIds: vi.fn((ids: number[]) => Promise.resolve(rows.filter((row) => ids.includes(row.id)))),
    cancelQueued: vi.fn((id: number) => Promise.resolve({ ...rows.find((row) => row.id === id)!, status: 'cancelled' })),
    dismiss: vi.fn((id: number) => Promise.resolve(rows.find((row) => row.id === id) ?? null)),
    find: vi.fn((id: number) => Promise.resolve(rows.find((row) => row.id === id) ?? null)),
  };
  const index = { request: vi.fn(() => Promise.resolve(9)) };
  const source = new ReadAlongIndexJobSource(
    new JobSourceRegistry(),
    repo as unknown as ReadAlongIndexRunsRepository,
    index as unknown as ReadAlongIndexService,
  );
  return { source, repo, index };
}

const query = { view: 'queue' as const, owner: null, cutoffAt: new Date(0), after: null, typeIndex: 13, limit: 50 };
const viewer = (user: RequestUser, all: boolean) => ({ user, access: { own: false, all } });

describe('ReadAlongIndexJobSource', () => {
  it('shows the index only to those who manage the server', async () => {
    const { source } = setup([run(1, 'running')]);
    expect(source.access(admin)).toEqual({ own: false, all: true });
    expect(source.access(reader)).toEqual({ own: false, all: false });
    expect(await source.list(query, viewer(reader, false))).toEqual([]);
    expect(await source.counts({ owner: null, cutoffAt: new Date(0) }, viewer(reader, false))).toMatchObject({ queue: 0, failed: 0 });
    expect(await source.list({ ...query, owner: { id: 1, ownerless: false } }, viewer(admin, true))).toEqual([]);
  });

  it('lists runs with their state, step and failure code, and counts them', async () => {
    const { source } = setup([run(1, 'running'), run(2, 'failed', { errorCode: 'interrupted' })]);
    const [running, failed] = await source.list(query, viewer(admin, true));
    expect(running?.item).toMatchObject({ kind: 'boot', status: 'running', phase: 'import', reason: null, requester: null, cost: null });
    expect(failed?.item).toMatchObject({ status: 'failed', reason: 'interrupted', finishedAt: created.toISOString() });
    expect(await source.counts({ owner: null, cutoffAt: new Date(0) }, viewer(admin, true))).toEqual({
      queue: 2,
      needsYou: 0,
      failed: 2,
      needsYou: 1,
      running: 1,
      queued: 1,
      paused: 0,
    });
  });

  it('shows a failed import as waiting on a person, with retry only: it cannot be dismissed while the pairs are read only', async () => {
    const failed = run(5, 'failed', { errorCode: 'import-shortfall', needsYou: true });
    const { source, repo, index } = setup([failed]);
    const [row] = await source.list({ ...query, view: 'needs-you' }, viewer(admin, true));
    expect(repo.pageForJobs).toHaveBeenCalledWith(expect.objectContaining({ view: 'needs-you' }));
    expect(row?.item).toMatchObject({ status: 'needs-you', reason: 'import-shortfall' });
    expect(source.actions(row!)).toEqual({ actions: ['retry'], note: null });
    expect(await source.act('dismiss', ['5'], viewer(admin, true))).toEqual([{ id: '5', outcome: 'refused', status: 'failed' }]);
    expect(repo.dismiss).not.toHaveBeenCalled();
    expect(await source.act('retry', ['5'], viewer(admin, true))).toEqual([{ id: '5', outcome: 'done', status: 'failed' }]);
    expect(index.request).toHaveBeenCalledWith('manual', admin.id);
  });

  it('offers cancel on a queued run and retry and dismiss on a failed one', () => {
    const { source } = setup([]);
    const row = (status: string, extra = {}) => ({ nativeId: '1', key: run(1, status).key, item: {} as never, run: run(1, status, extra) as never });
    expect(source.actions(row('queued')).actions).toEqual(['cancel']);
    expect(source.actions(row('failed')).actions).toEqual(['retry', 'dismiss']);
    expect(source.actions(row('failed', { dismissedAt: created })).actions).toEqual(['retry']);
    expect(source.actions(row('running')).actions).toEqual([]);
    expect(source.actions(row('completed')).actions).toEqual([]);
  });

  it('cancels, dismisses and retries, refuses what does not apply, and hides runs from others', async () => {
    const { source, repo, index } = setup([run(1, 'queued'), run(2, 'failed'), run(3, 'completed')]);
    expect(await source.act('cancel', ['1'], viewer(admin, true))).toEqual([{ id: '1', outcome: 'done', status: 'cancelled' }]);
    expect(await source.act('dismiss', ['2'], viewer(admin, true))).toEqual([{ id: '2', outcome: 'done', status: 'failed' }]);
    expect(await source.act('retry', ['2'], viewer(admin, true))).toEqual([{ id: '2', outcome: 'done', status: 'failed' }]);
    expect(index.request).toHaveBeenCalledWith('manual', admin.id);
    expect(await source.act('cancel', ['3'], viewer(admin, true))).toEqual([{ id: '3', outcome: 'refused', status: 'completed' }]);
    expect(await source.act('cancel', ['1', 'x'], viewer(reader, false))).toEqual([
      { id: '1', outcome: 'not-found', status: null },
      { id: 'x', outcome: 'not-found', status: null },
    ]);
    expect(repo.cancelQueued).toHaveBeenCalledTimes(1);
  });
});
