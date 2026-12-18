import { Permission } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import type { JobViewer } from '../jobs/job-source';
import { StorygraphSyncJobSource } from './storygraph-sync-job-source';
import type { StorygraphRunPageRow } from './storygraph-sync-runs.repository';

function user(id: number, permissions: Permission[] = [], isSuperuser = false): RequestUser {
  return { id, active: true, isSuperuser, permissions } as unknown as RequestUser;
}

const reader = user(7, [Permission.StorygraphSync]);
const stranger = user(9, [Permission.StorygraphSync]);
const manager = user(2, [Permission.ManageAppSettings]);
const AT = new Date('2026-12-17T12:00:00.000Z');
const LATER = new Date('2026-12-17T12:05:00.000Z');

function viewer(who: RequestUser, source: StorygraphSyncJobSource): JobViewer {
  return { user: who, access: source.access(who) };
}

function page(change: Partial<StorygraphRunPageRow> = {}): StorygraphRunPageRow {
  return {
    id: 31,
    userId: reader.id,
    trigger: 'manual',
    status: 'running',
    totalBooks: 12,
    processedBooks: 5,
    syncedBooks: 4,
    skippedBooks: 1,
    failedBooks: 0,
    errorCode: null,
    retryAt: null,
    pausedAt: null,
    createdAt: AT,
    startedAt: AT,
    heartbeatAt: AT,
    finishedAt: null,
    dismissedAt: null,
    requesterName: 'Mira',
    key: { prefix: [0, 0], suffix: [1], id: 31 },
    ...change,
  };
}

function makeSource() {
  const registry = new JobSourceRegistry();
  const repo = {
    pageForJobs: vi.fn((): Promise<StorygraphRunPageRow[]> => Promise.resolve([])),
    countForJobs: vi.fn(() => Promise.resolve({ running: 1, paused: 2, failed: 3 })),
  };
  const runs = {
    findByIds: vi.fn(() => Promise.resolve([page()])),
    dismiss: vi.fn(() => Promise.resolve(page({ status: 'failed', dismissedAt: LATER }))),
  };
  const sync = {
    cancelRun: vi.fn((): Promise<string> => Promise.resolve('cancelled')),
    syncAll: vi.fn(() => Promise.resolve(32)),
  };
  const source = new StorygraphSyncJobSource(registry, repo as never, runs as never, sync as never);
  source.onModuleInit();
  return { source, registry, repo, runs, sync };
}

const listQuery = { owner: { id: reader.id, ownerless: false }, cutoffAt: AT, after: null, typeIndex: 12, limit: 50 };

describe('StorygraphSyncJobSource', () => {
  it('registers as the storygraph-sync type', () => {
    const { source, registry } = makeSource();
    expect(source.type).toBe('storygraph-sync');
    expect(registry.get('storygraph-sync')).toBe(source);
  });

  it('shows a reader their own syncs and a server manager everyone’s', () => {
    const { source } = makeSource();
    expect(source.access(reader)).toEqual({ own: true, all: false });
    expect(source.access(manager)).toEqual({ own: false, all: true });
    expect(source.access(user(4))).toEqual({ own: false, all: false });
  });

  it('lists a running sync with its progress and the account it runs for', async () => {
    const { source, repo } = makeSource();
    repo.pageForJobs.mockResolvedValue([page()]);

    const [row] = await source.list({ ...listQuery, view: 'queue' });

    expect(repo.pageForJobs).toHaveBeenCalledWith(expect.objectContaining({ view: 'queue', owner: { id: reader.id } }));
    expect(row!.item).toMatchObject({
      status: 'running',
      kind: 'manual',
      done: 5,
      total: 12,
      requester: { id: reader.id, name: 'Mira' },
      startedAt: AT.toISOString(),
      finishedAt: null,
      reason: null,
    });
  });

  it('lists a sync held by the bot check as paused, with its reason and since when', async () => {
    const { source, repo } = makeSource();
    repo.pageForJobs.mockResolvedValue([page({ status: 'paused', pausedAt: AT, retryAt: LATER })]);

    const [row] = await source.list({ ...listQuery, view: 'queue' });

    expect(row!.item).toMatchObject({ status: 'paused', reason: 'bot-check', pausedAt: AT.toISOString() });
  });

  it('lists an ended sync with its failed books and its error code', async () => {
    const { source, repo } = makeSource();
    repo.pageForJobs.mockResolvedValue([
      page({ status: 'completed', failedBooks: 2, finishedAt: LATER }),
      page({ id: 30, status: 'failed', errorCode: 'interrupted', finishedAt: LATER }),
    ]);

    const [completed, failed] = await source.list({ ...listQuery, view: 'history' });

    expect(completed!.item).toMatchObject({ status: 'completed', finishedAt: LATER.toISOString(), extra: { failed: 2 } });
    expect(failed!.item).toMatchObject({ status: 'failed', reason: 'interrupted' });
  });

  it('counts the paused syncs in the queue', async () => {
    const { source } = makeSource();
    expect(await source.counts({ owner: null, cutoffAt: AT }, viewer(manager, source))).toEqual({
      queue: 3,
      needsYou: 0,
      failed: 3,
      running: 1,
      queued: 0,
      paused: 2,
    });
  });

  it('opens every sync on the StoryGraph settings', async () => {
    const { source } = makeSource();
    const subjects = await source.describe([{ nativeId: '31', key: page().key, item: {} as never }]);
    expect(subjects.get('31')).toEqual({ label: null, byline: null, image: null, url: '/settings/storygraph' });
  });

  it('offers cancel on a running or paused sync and retry or dismiss on a failed one', () => {
    const { source } = makeSource();
    const as = viewer(reader, source);
    const row = (change: Partial<StorygraphRunPageRow>) => ({ nativeId: '31', key: page().key, item: {} as never, run: page(change) });

    expect(source.actions(row({ status: 'running' }), as).actions).toEqual(['cancel']);
    expect(source.actions(row({ status: 'paused' }), as).actions).toEqual(['cancel']);
    expect(source.actions(row({ status: 'failed' }), as).actions).toEqual(['retry', 'dismiss']);
    expect(source.actions(row({ status: 'failed', dismissedAt: LATER }), as).actions).toEqual([]);
    expect(source.actions(row({ status: 'completed' }), as).actions).toEqual([]);
  });

  it('lets a manager cancel or dismiss another account’s sync but not retry it with that account’s session', () => {
    const { source } = makeSource();
    const row = { nativeId: '31', key: page().key, item: {} as never, run: page({ status: 'failed' }) };
    expect(source.actions(row, viewer(manager, source)).actions).toEqual(['dismiss']);
  });

  it('cancels the chosen run through the sync service', async () => {
    const { source, sync } = makeSource();
    expect(await source.act('cancel', ['31'], viewer(reader, source))).toEqual([{ id: '31', outcome: 'done', status: 'cancelled' }]);
    expect(sync.cancelRun).toHaveBeenCalledWith(expect.objectContaining({ id: 31, userId: reader.id }));
  });

  it('reports the run as it stands when it ended before the cancel landed', async () => {
    const { source, sync } = makeSource();
    sync.cancelRun.mockResolvedValue('completed');
    expect(await source.act('cancel', ['31'], viewer(reader, source))).toEqual([{ id: '31', outcome: 'skipped', status: 'completed' }]);
  });

  it('retries a failed sync with a new pass and moves the failed one out of Failed', async () => {
    const { source, runs, sync } = makeSource();
    runs.findByIds.mockResolvedValue([page({ status: 'failed', finishedAt: LATER })]);

    expect(await source.act('retry', ['31'], viewer(reader, source))).toEqual([{ id: '31', outcome: 'done', status: 'failed' }]);
    expect(sync.syncAll).toHaveBeenCalledWith(reader, 'manual');
    expect(runs.dismiss).toHaveBeenCalled();
  });

  it('refuses a retry the account can no longer run and keeps the failed sync in Failed', async () => {
    const { source, runs, sync } = makeSource();
    runs.findByIds.mockResolvedValue([page({ status: 'failed', finishedAt: LATER })]);
    sync.syncAll.mockResolvedValue(0);

    expect(await source.act('retry', ['31'], viewer(reader, source))).toEqual([{ id: '31', outcome: 'refused', status: 'failed' }]);
    expect(runs.dismiss).not.toHaveBeenCalled();
  });

  it('skips an action the sync’s state no longer allows', async () => {
    const { source, runs } = makeSource();
    runs.findByIds.mockResolvedValue([page({ status: 'completed' })]);
    expect(await source.act('cancel', ['31'], viewer(reader, source))).toEqual([{ id: '31', outcome: 'skipped', status: 'completed' }]);
  });

  it('treats another account’s sync as missing for a reader, and an unknown id the same', async () => {
    const { source, sync } = makeSource();
    expect(await source.act('cancel', ['31', 'abc'], viewer(stranger, source))).toEqual([
      { id: '31', outcome: 'not-found', status: null },
      { id: 'abc', outcome: 'not-found', status: null },
    ]);
    expect(sync.cancelRun).not.toHaveBeenCalled();
  });
});
