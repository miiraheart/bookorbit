import { describe, expect, it, vi } from 'vitest';
import { Permission } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { MaintenanceRun } from '../../db/schema';
import type { JobViewer, SourceListQuery } from '../jobs/job-source';
import { MaintenanceJobSource } from './maintenance-job-source';

function run(overrides: Partial<MaintenanceRun> = {}): MaintenanceRun {
  const at = new Date('2026-12-18T10:00:00Z');
  return {
    id: 4,
    taskKey: 'audio-bitrate',
    signature: 'v1',
    status: 'running',
    attempt: 1,
    done: 40,
    total: 200,
    failedCount: 0,
    extra: { measured: 38, unmeasured: 1, missing: 1 },
    checkpoint: { afterId: 40 },
    errorCode: null,
    workerId: 'w',
    notBefore: at,
    createdAt: at,
    startedAt: at,
    heartbeatAt: at,
    finishedAt: null,
    dismissedAt: null,
    ...overrides,
  };
}

function user(overrides: Partial<RequestUser> = {}): RequestUser {
  return { id: 2, active: true, isSuperuser: false, permissions: [], ...overrides } as unknown as RequestUser;
}

const admin = user({ permissions: [Permission.ManageAppSettings] });
const reader = user({ id: 3 });

function setup() {
  const registry = { register: vi.fn() };
  const repo = {
    pageForJobs: vi.fn().mockResolvedValue([{ ...run(), key: { prefix: [0, 0], suffix: [1], id: 4 } }]),
    countForJobs: vi.fn().mockResolvedValue({ running: 1, queued: 2, failed: 1 }),
  };
  const runner = {
    findByIds: vi.fn().mockResolvedValue([]),
    cancel: vi.fn().mockImplementation((r: MaintenanceRun) => Promise.resolve({ ...r, status: 'cancelled' })),
    retry: vi.fn().mockResolvedValue(run({ status: 'queued' })),
    dismiss: vi.fn().mockResolvedValue(run({ status: 'failed' })),
  };
  const source = new MaintenanceJobSource(registry as never, repo as never, runner as never);
  return { source, registry, repo, runner };
}

function viewer(u: RequestUser, source: MaintenanceJobSource): JobViewer {
  return { user: u, access: source.access(u) };
}

const query = (owner: SourceListQuery['owner']): SourceListQuery => ({
  view: 'queue',
  owner,
  cutoffAt: new Date(),
  after: null,
  typeIndex: 14,
  limit: 50,
});

describe('MaintenanceJobSource', () => {
  it('registers itself, and only accounts that manage the server see maintenance', () => {
    const { source, registry } = setup();
    source.onModuleInit();
    expect(registry.register).toHaveBeenCalledWith(source);
    expect(source.access(admin)).toEqual({ own: false, all: true });
    expect(source.access(user({ isSuperuser: true }))).toEqual({ own: false, all: true });
    expect(source.access(reader)).toEqual({ own: false, all: false });
    expect(source.access(user({ active: false, permissions: [Permission.ManageAppSettings] }))).toEqual({ own: false, all: false });
  });

  it('lists a run with its task as the kind, its progress and its counts', async () => {
    const { source } = setup();
    const [row] = await source.list(query({ id: 2, ownerless: true }));
    expect(row!.nativeId).toBe('4');
    expect(row!.item).toMatchObject({
      kind: 'audio-bitrate',
      status: 'running',
      done: 40,
      total: 200,
      requester: null,
      finishedAt: null,
      extra: { measured: 38, unmeasured: 1, missing: 1 },
    });
  });

  it('shows nothing to a read limited to one account without ownerless work', async () => {
    const { source, repo } = setup();
    await expect(source.list(query({ id: 2, ownerless: false }))).resolves.toEqual([]);
    await expect(source.counts({ owner: { id: 2, ownerless: false }, cutoffAt: new Date() })).resolves.toMatchObject({ queue: 0, failed: 0 });
    expect(repo.pageForJobs).not.toHaveBeenCalled();
  });

  it('counts running and waiting runs in the queue', async () => {
    const { source } = setup();
    await expect(source.counts({ owner: null, cutoffAt: new Date() })).resolves.toEqual({
      queue: 3,
      needsYou: 0,
      failed: 1,
      running: 1,
      queued: 2,
      paused: 0,
    });
  });

  it('offers cancel on waiting and running runs, retry and dismiss on failed ones, nothing to others', () => {
    const { source } = setup();
    const offered = (r: MaintenanceRun, u = admin) =>
      source.actions(
        { nativeId: '4', key: { prefix: [], suffix: [], id: 4 }, run: { ...r, key: { prefix: [], suffix: [], id: 4 } }, item: {} as never },
        viewer(u, source),
      ).actions;
    expect(offered(run({ status: 'queued' }))).toEqual(['cancel']);
    expect(offered(run())).toEqual(['cancel']);
    expect(offered(run({ status: 'failed' }))).toEqual(['retry', 'dismiss']);
    expect(offered(run({ status: 'failed', dismissedAt: new Date() }))).toEqual([]);
    expect(offered(run({ status: 'completed' }))).toEqual([]);
    expect(offered(run({ status: 'failed' }), reader)).toEqual([]);
  });

  it('acts on runs: cancel, retry, dismiss, and refuses what it cannot do', async () => {
    const { source, runner } = setup();
    runner.findByIds.mockResolvedValue([run({ id: 4 }), run({ id: 5, status: 'failed' }), run({ id: 6, status: 'completed' })]);
    const v = viewer(admin, source);

    await expect(source.act('cancel', ['4'], v)).resolves.toEqual([{ id: '4', outcome: 'done', status: 'cancelled' }]);
    await expect(source.act('retry', ['5'], v)).resolves.toEqual([{ id: '5', outcome: 'done', status: 'failed' }]);
    runner.retry.mockResolvedValueOnce(null);
    await expect(source.act('retry', ['5'], v)).resolves.toEqual([{ id: '5', outcome: 'refused', status: 'failed' }]);
    await expect(source.act('dismiss', ['5'], v)).resolves.toEqual([{ id: '5', outcome: 'done', status: 'failed' }]);
    await expect(source.act('cancel', ['6'], v)).resolves.toEqual([{ id: '6', outcome: 'skipped', status: 'completed' }]);
    await expect(source.act('cancel', ['nope', '99'], v)).resolves.toEqual([
      { id: 'nope', outcome: 'not-found', status: null },
      { id: '99', outcome: 'not-found', status: null },
    ]);
  });

  it('reads as not found to a viewer who does not manage the server', async () => {
    const { source, runner } = setup();
    runner.findByIds.mockResolvedValue([run({ id: 4 })]);
    await expect(source.act('cancel', ['4'], viewer(reader, source))).resolves.toEqual([{ id: '4', outcome: 'not-found', status: null }]);
    expect(runner.cancel).not.toHaveBeenCalled();
  });
});
