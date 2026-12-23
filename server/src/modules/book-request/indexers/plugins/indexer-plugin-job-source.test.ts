import { Permission } from '@bookorbit/types';

import type { RequestUser } from '../../../../common/types/request-user';
import type { RequestIndexerPluginRun } from '../../../../db/schema';
import type { JobViewer } from '../../../jobs/job-source';
import { JobSourceRegistry } from '../../../jobs/job-source.registry';
import { IndexerPluginJobSource } from './indexer-plugin-job-source';
import type { PluginRunPageRow } from './plugin-runs.repository';

function user(id: number, isSuperuser = false, permissions: Permission[] = []): RequestUser {
  return { id, active: true, isSuperuser, permissions, email: `user${id}@example.com` } as unknown as RequestUser;
}

const admin = user(1, true);
const settingsManager = user(2, false, [Permission.ManageAppSettings]);
const AT = new Date('2026-12-24T09:00:00.000Z');
const LATER = new Date('2026-12-24T09:00:04.000Z');

function viewer(who: RequestUser, source: IndexerPluginJobSource): JobViewer {
  return { user: who, access: source.access(who) };
}

function run(change: Partial<RequestIndexerPluginRun> = {}): RequestIndexerPluginRun {
  return {
    id: 12,
    kind: 'install',
    pluginType: 'audiobookbay',
    directory: 'audiobookbay',
    label: 'AudioBookBay',
    fromVersion: '3.0.0',
    toVersion: '3.1.0',
    sourceSha256: 'a'.repeat(64),
    status: 'running',
    errorCode: null,
    requestedByUserId: admin.id,
    createdAt: AT,
    startedAt: AT,
    finishedAt: null,
    dismissedAt: null,
    ...change,
  };
}

function page(change: Partial<RequestIndexerPluginRun> = {}): PluginRunPageRow {
  return { ...run(change), requesterName: 'Mira', key: { prefix: [0, 0], suffix: [1], id: 12 } };
}

function makeSource(rows: RequestIndexerPluginRun[] = [run()]) {
  const registry = new JobSourceRegistry();
  const repo = {
    pageForJobs: vi.fn((): Promise<PluginRunPageRow[]> => Promise.resolve([page()])),
    countForJobs: vi.fn(() => Promise.resolve({ running: 1, queued: 2, failed: 3 })),
  };
  const runs = {
    findByIds: vi.fn(() => Promise.resolve(rows)),
    cancel: vi.fn((row: RequestIndexerPluginRun) => Promise.resolve({ ...row, status: 'cancelled' as const })),
    dismiss: vi.fn((row: RequestIndexerPluginRun) => Promise.resolve({ ...row, dismissedAt: LATER })),
  };
  const updates = { checkAndInstall: vi.fn(() => Promise.resolve({ type: 'audiobookbay', state: 'current' })) };
  const restores = { restore: vi.fn(() => Promise.resolve({ runId: 13 })) };
  const source = new IndexerPluginJobSource(registry, repo as never, runs as never, updates as never, restores as never);
  source.onModuleInit();
  return { source, registry, repo, runs, updates, restores };
}

const listQuery = { owner: null, cutoffAt: AT, after: null, typeIndex: 13, limit: 50 };

describe('IndexerPluginJobSource', () => {
  it('registers as the indexer-plugin type', () => {
    const { source, registry } = makeSource();
    expect(registry.get('indexer-plugin')).toBe(source);
  });

  /** Changing the code the server runs is an administrator's act, so managing settings is not enough to see it. */
  it('shows plugin changes to administrators only', () => {
    const { source } = makeSource();
    expect(source.access(admin)).toEqual({ own: true, all: true });
    expect(source.access(settingsManager)).toEqual({ own: false, all: false });
    expect(source.access({ ...admin, active: false } as RequestUser)).toEqual({ own: false, all: false });
  });

  it.each(['queue', 'failed', 'history'] as const)('reads the %s view through the repository with its cursor', async (view) => {
    const { source, repo } = makeSource();
    const after = { prefix: [0, 0], suffix: [5], id: 3, typeIndex: 13 };

    await source.list({ ...listQuery, view, after }, viewer(admin, source));

    expect(repo.pageForJobs).toHaveBeenCalledWith({ view, owner: null, cutoffAt: AT, after, typeIndex: 13, limit: 50 });
  });

  it('lists a run with its kind, its state and the account that asked', async () => {
    const { source } = makeSource();

    const [row] = await source.list({ ...listQuery, view: 'queue' }, viewer(admin, source));

    expect(row).toMatchObject({
      nativeId: '12',
      item: { kind: 'install', status: 'running', reason: null, requester: { id: 1, name: 'Mira' }, startedAt: AT.toISOString(), finishedAt: null },
    });
  });

  it('gives a failed run its stable reason and the automatic one no requester', async () => {
    const { source, repo } = makeSource();
    repo.pageForJobs.mockResolvedValueOnce([
      page({ kind: 'auto-update', status: 'failed', errorCode: 'fetch-failed', requestedByUserId: null, finishedAt: LATER }),
    ]);

    const [row] = await source.list({ ...listQuery, view: 'failed' }, viewer(admin, source));

    expect(row.item).toMatchObject({ status: 'failed', reason: 'fetch-failed', requester: null, finishedAt: LATER.toISOString() });
  });

  it('names the plugin and its versions, and opens on the request sources settings', async () => {
    const { source } = makeSource();
    const rows = await source.list({ ...listQuery, view: 'queue' }, viewer(admin, source));

    const subjects = await source.describe(rows);

    expect(subjects.get('12')).toEqual({ label: 'AudioBookBay', byline: '3.0.0 → 3.1.0', image: null, url: '/settings/admin/requests' });
  });

  it('counts the running and the waiting together as the queue', async () => {
    const { source } = makeSource();
    await expect(source.counts({ owner: null, cutoffAt: AT }, viewer(admin, source))).resolves.toEqual({
      queue: 3,
      needsYou: 0,
      failed: 3,
      running: 1,
      queued: 2,
      paused: 0,
    });
  });

  it('offers cancel on a waiting run and nothing but a note on a running one', async () => {
    const { source } = makeSource();
    const v = viewer(admin, source);
    const [queued] = await source.list({ ...listQuery, view: 'queue' }, v);
    queued.run = page({ status: 'queued' });

    expect(source.actions(queued, v, Date.now())).toEqual({ actions: ['cancel'], note: null });
    queued.run = page({ status: 'running' });
    expect(source.actions(queued, v, Date.now())).toEqual({ actions: [], note: 'indexer-plugin-running' });
  });

  /** An uploaded file is not kept, so only work that can be had again is retried. */
  it('offers retry on a failed update or restore that can run again, and only dismiss on a failed upload', async () => {
    const { source } = makeSource();
    const v = viewer(admin, source);
    const [row] = await source.list({ ...listQuery, view: 'failed' }, v);

    row.run = page({ kind: 'update', status: 'failed', errorCode: 'fetch-failed' });
    expect(source.actions(row, v, Date.now()).actions).toEqual(['retry', 'dismiss']);
    row.run = page({ kind: 'install', status: 'failed', errorCode: 'interrupted' });
    expect(source.actions(row, v, Date.now()).actions).toEqual(['dismiss']);
    row.run = page({ kind: 'restore', status: 'failed', errorCode: 'load-failed' });
    expect(source.actions(row, v, Date.now()).actions).toEqual(['dismiss']);
  });

  it('cancels a waiting run', async () => {
    const { source, runs } = makeSource([run({ status: 'queued' })]);

    await expect(source.act('cancel', ['12'], viewer(admin, source))).resolves.toEqual([{ id: '12', outcome: 'done', status: 'cancelled' }]);
    expect(runs.cancel).toHaveBeenCalled();
  });

  it('retries a failed restore as a new restore of the same folder, then lets the old run leave Failed', async () => {
    const { source, restores, runs } = makeSource([run({ kind: 'restore', status: 'failed', errorCode: 'interrupted' })]);

    await expect(source.act('retry', ['12'], viewer(admin, source))).resolves.toEqual([{ id: '12', outcome: 'done', status: 'failed' }]);
    expect(restores.restore).toHaveBeenCalledWith('audiobookbay', { id: 1, name: 'user1@example.com' });
    expect(runs.dismiss).toHaveBeenCalled();
  });

  it('retries a failed automatic update as a check and install in the administrator’s name', async () => {
    const { source, updates } = makeSource([run({ kind: 'auto-update', status: 'failed', errorCode: 'check-failed', requestedByUserId: null })]);

    await source.act('retry', ['12'], viewer(admin, source));

    expect(updates.checkAndInstall).toHaveBeenCalledWith('audiobookbay', { id: 1, name: 'user1@example.com' });
  });

  it('skips an action the state does not allow', async () => {
    const { source } = makeSource([run({ status: 'running' })]);

    await expect(source.act('cancel', ['12'], viewer(admin, source))).resolves.toEqual([{ id: '12', outcome: 'skipped', status: 'running' }]);
  });

  it('acts on nothing for someone who is not an administrator, whatever the list said', async () => {
    const { source, runs } = makeSource([run({ status: 'failed', errorCode: 'fetch-failed' })]);

    await expect(source.act('dismiss', ['12', 'x'], viewer(settingsManager, source))).resolves.toEqual([
      { id: '12', outcome: 'not-found', status: null },
      { id: 'x', outcome: 'not-found', status: null },
    ]);
    expect(runs.dismiss).not.toHaveBeenCalled();
  });

  it('reports an action that threw as an error rather than done', async () => {
    const { source, restores } = makeSource([run({ kind: 'restore', status: 'failed', errorCode: 'interrupted' })]);
    restores.restore.mockRejectedValueOnce(new Error('no backup'));

    await expect(source.act('retry', ['12'], viewer(admin, source))).resolves.toEqual([{ id: '12', outcome: 'error', status: 'failed' }]);
  });
});
