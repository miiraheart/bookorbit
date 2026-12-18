import { Permission } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import type { JobViewer } from '../jobs/job-source';
import { GoodreadsSyncJobSource } from './goodreads-sync-job-source';
import type { GoodreadsRunPageRow } from './goodreads-sync-runs.repository';

function user(id: number, permissions: Permission[] = [], isSuperuser = false, active = true): RequestUser {
  return { id, active, isSuperuser, permissions } as unknown as RequestUser;
}

const member = user(7);
const stranger = user(9);
const manager = user(2, [Permission.ManageAppSettings]);
const AT = new Date('2026-12-18T12:00:00.000Z');
const LATER = new Date('2026-12-18T12:05:00.000Z');

function viewer(who: RequestUser, source: GoodreadsSyncJobSource): JobViewer {
  return { user: who, access: source.access(who) };
}

function page(change: Partial<GoodreadsRunPageRow> = {}): GoodreadsRunPageRow {
  return {
    id: 31,
    userId: member.id,
    trigger: 'scheduled',
    status: 'running',
    sourcesTotal: 3,
    sourcesDone: 1,
    sourcesFailed: 0,
    itemsRead: 120,
    errorCode: null,
    againRequestedAt: null,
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
    pageForJobs: vi.fn((): Promise<GoodreadsRunPageRow[]> => Promise.resolve([])),
    countForJobs: vi.fn(() => Promise.resolve({ running: 1, paused: 2, failed: 3 })),
  };
  const runs = {
    findByIds: vi.fn(() => Promise.resolve([page()])),
    dismiss: vi.fn(() => Promise.resolve(page({ status: 'failed', dismissedAt: LATER }))),
  };
  const sync = {
    cancel: vi.fn((): Promise<string | null> => Promise.resolve('stopping')),
    request: vi.fn(() => Promise.resolve(page({ id: 32 }))),
  };
  const source = new GoodreadsSyncJobSource(registry, repo as never, runs as never, sync as never);
  source.onModuleInit();
  return { source, registry, repo, runs, sync };
}

const listQuery = { owner: { id: member.id, ownerless: false }, cutoffAt: AT, after: null, typeIndex: 13, limit: 50 };
const row = (change: Partial<GoodreadsRunPageRow>) => ({ nativeId: '31', key: page().key, item: {} as never, run: page(change) });

describe('GoodreadsSyncJobSource', () => {
  it('registers as the goodreads-sync type', () => {
    const { source, registry } = makeSource();
    expect(source.type).toBe('goodreads-sync');
    expect(registry.get('goodreads-sync')).toBe(source);
  });

  it('shows every signed-in member their own passes and a server manager everyone’s', () => {
    const { source } = makeSource();
    expect(source.access(member)).toEqual({ own: true, all: false });
    expect(source.access(manager)).toEqual({ own: true, all: true });
    expect(source.access(user(1, [], true))).toEqual({ own: true, all: true });
    expect(source.access(user(4, [Permission.ManageAppSettings], false, false))).toEqual({ own: false, all: false });
  });

  it('lists a running pass with its sources done and the account it reads for', async () => {
    const { source, repo } = makeSource();
    repo.pageForJobs.mockResolvedValue([page()]);
    const [listed] = await source.list({ ...listQuery, view: 'queue' });
    expect(repo.pageForJobs).toHaveBeenCalledWith(expect.objectContaining({ view: 'queue', owner: { id: member.id } }));
    expect(listed!.item).toMatchObject({
      status: 'running',
      kind: 'scheduled',
      done: 1,
      total: 3,
      requester: { id: member.id, name: 'Mira' },
      startedAt: AT.toISOString(),
      finishedAt: null,
      reason: null,
    });
  });

  it('lists a pass held by the shared Goodreads pause as paused, and ended passes with their outcome', async () => {
    const { source, repo } = makeSource();
    repo.pageForJobs.mockResolvedValue([
      page({ status: 'paused', pausedAt: AT, retryAt: LATER }),
      page({ id: 30, status: 'completed', sourcesFailed: 1, finishedAt: LATER }),
      page({ id: 29, status: 'failed', errorCode: 'interrupted', finishedAt: LATER }),
    ]);
    const [paused, completed, failed] = await source.list({ ...listQuery, view: 'history' });
    expect(paused!.item).toMatchObject({ status: 'paused', reason: 'paused', pausedAt: AT.toISOString(), finishedAt: null });
    expect(completed!.item).toMatchObject({ status: 'completed', finishedAt: LATER.toISOString(), extra: { failed: 1 } });
    expect(failed!.item).toMatchObject({ status: 'failed', reason: 'interrupted' });
  });

  it('counts the paused passes in the queue', async () => {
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

  it('opens every pass on the Goodreads page', async () => {
    const { source } = makeSource();
    const subjects = await source.describe([{ nativeId: '31', key: page().key, item: {} as never }]);
    expect(subjects.get('31')).toEqual({ label: null, byline: null, image: null, url: '/goodreads' });
  });

  it('offers cancel on a running or paused pass, retry or dismiss on a failed one, and only the account itself retries', () => {
    const { source } = makeSource();
    const own = viewer(member, source);
    expect(source.actions(row({ status: 'running' }), own).actions).toEqual(['cancel']);
    expect(source.actions(row({ status: 'paused' }), own).actions).toEqual(['cancel']);
    expect(source.actions(row({ status: 'failed' }), own).actions).toEqual(['retry', 'dismiss']);
    expect(source.actions(row({ status: 'failed', dismissedAt: LATER }), own).actions).toEqual([]);
    expect(source.actions(row({ status: 'completed' }), own).actions).toEqual([]);
    expect(source.actions(row({ status: 'failed' }), viewer(manager, source)).actions).toEqual(['dismiss']);
  });

  it('stops a pass driven here at its next source, and ends at once one driven nowhere', async () => {
    const { source, sync } = makeSource();
    expect(await source.act('cancel', ['31'], viewer(member, source))).toEqual([{ id: '31', outcome: 'done', status: 'running' }]);
    expect(sync.cancel).toHaveBeenCalledWith(expect.objectContaining({ id: 31, userId: member.id }));
    sync.cancel.mockResolvedValue('cancelled');
    expect(await source.act('cancel', ['31'], viewer(member, source))).toEqual([{ id: '31', outcome: 'done', status: 'cancelled' }]);
    sync.cancel.mockResolvedValue(null);
    expect(await source.act('cancel', ['31'], viewer(member, source))).toEqual([{ id: '31', outcome: 'skipped', status: 'running' }]);
  });

  it('retries a failed pass with a new one and moves the failed one out of Failed', async () => {
    const { source, runs, sync } = makeSource();
    runs.findByIds.mockResolvedValue([page({ status: 'failed', finishedAt: LATER })]);
    expect(await source.act('retry', ['31'], viewer(member, source))).toEqual([{ id: '31', outcome: 'done', status: 'failed' }]);
    expect(sync.request).toHaveBeenCalledWith(member.id, 'retry');
    expect(runs.dismiss).toHaveBeenCalled();
  });

  it('refuses a retry when the account has no source left to read, and keeps it in Failed', async () => {
    const { source, runs, sync } = makeSource();
    runs.findByIds.mockResolvedValue([page({ status: 'failed', finishedAt: LATER })]);
    sync.request.mockResolvedValue(null as never);
    expect(await source.act('retry', ['31'], viewer(member, source))).toEqual([{ id: '31', outcome: 'refused', status: 'failed' }]);
    expect(runs.dismiss).not.toHaveBeenCalled();
  });

  it('refuses a manager’s retry of another account’s pass', async () => {
    const { source, runs, sync } = makeSource();
    runs.findByIds.mockResolvedValue([page({ status: 'failed', finishedAt: LATER })]);
    expect(await source.act('retry', ['31'], viewer(manager, source))).toEqual([{ id: '31', outcome: 'refused', status: 'failed' }]);
    expect(sync.request).not.toHaveBeenCalled();
  });

  it('treats another account’s pass as missing for a member, and an unknown id the same', async () => {
    const { source, sync } = makeSource();
    expect(await source.act('cancel', ['31', 'abc'], viewer(stranger, source))).toEqual([
      { id: '31', outcome: 'not-found', status: null },
      { id: 'abc', outcome: 'not-found', status: null },
    ]);
    expect(sync.cancel).not.toHaveBeenCalled();
  });
});
