import { Permission } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { JobViewer } from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { DiscoverRefreshJobSource } from './discover-refresh-job-source';
import type { DiscoverRunPageRow } from './discover-refresh-runs.repository';

function user(id: number, permissions: Permission[] = [], isSuperuser = false): RequestUser {
  return { id, active: true, isSuperuser, permissions } as unknown as RequestUser;
}

const configurer = user(3, [Permission.ManageMetadataConfig]);
const settingsAdmin = user(2, [Permission.ManageAppSettings]);
const reader = user(9, [Permission.LibraryRead]);
const AT = new Date('2026-12-18T03:30:00.000Z');
const LATER = new Date('2026-12-18T03:50:00.000Z');

function page(change: Partial<DiscoverRunPageRow> = {}): DiscoverRunPageRow {
  return {
    id: 12,
    kind: 'nightly',
    source: null,
    requestedBy: null,
    status: 'running',
    requests: 40,
    feedsOk: 20,
    feedsFailed: 0,
    errorCode: null,
    error: null,
    createdAt: AT,
    startedAt: AT,
    heartbeatAt: AT,
    finishedAt: null,
    dismissedAt: null,
    requesterName: null,
    key: { prefix: [0, 0], suffix: [1], id: 12 },
    ...change,
  };
}

function makeSource() {
  const registry = new JobSourceRegistry();
  const repo = {
    pageForJobs: vi.fn((): Promise<DiscoverRunPageRow[]> => Promise.resolve([])),
    countForJobs: vi.fn(() => Promise.resolve({ running: 1, failed: 2 })),
  };
  const runs = {
    findByIds: vi.fn(() => Promise.resolve([page({ status: 'failed', errorCode: 'challenge', finishedAt: LATER })])),
    dismiss: vi.fn(() => Promise.resolve(null)),
  };
  const refresh = {
    launch: vi.fn<(kind: string, by: number | null) => Promise<boolean>>(() => Promise.resolve(true)),
  };
  const source = new DiscoverRefreshJobSource(registry, repo as never, runs as never, refresh as never);
  source.onModuleInit();
  return { source, registry, repo, runs, refresh };
}

const viewer = (who: RequestUser, source: DiscoverRefreshJobSource): JobViewer => ({ user: who, access: source.access(who) });
const query = { owner: null, cutoffAt: AT, after: null, typeIndex: 13, limit: 50 };

describe('DiscoverRefreshJobSource', () => {
  it('registers as the discover-refresh type and shows only to those who run Discover or the server', () => {
    const { source, registry } = makeSource();
    expect(registry.get('discover-refresh')).toBe(source);
    expect(source.access(configurer)).toEqual({ own: false, all: true });
    expect(source.access(settingsAdmin)).toEqual({ own: false, all: true });
    expect(source.access(reader)).toEqual({ own: false, all: false });
  });

  it('lists a running pass with the lists read so far', async () => {
    const { source, repo } = makeSource();
    repo.pageForJobs.mockResolvedValue([page()]);
    const [row] = await source.list({ ...query, view: 'queue' });
    expect(row!.item).toMatchObject({ status: 'running', kind: 'nightly', done: 20, total: null, finishedAt: null, reason: null, requester: null });
  });

  it('lists an admin’s full pass a bot challenge stopped, with its code and the admin', async () => {
    const { source, repo } = makeSource();
    repo.pageForJobs.mockResolvedValue([
      page({ kind: 'full', status: 'failed', errorCode: 'challenge', feedsFailed: 2, finishedAt: LATER, requestedBy: 3, requesterName: 'Mira' }),
    ]);
    const [row] = await source.list({ ...query, view: 'failed' });
    expect(row!.item).toMatchObject({
      status: 'failed',
      kind: 'full',
      reason: 'challenge',
      finishedAt: LATER.toISOString(),
      requester: { id: 3, name: 'Mira' },
      extra: { failed: 2 },
    });
  });

  it('counts the running pass in the queue', async () => {
    const { source } = makeSource();
    expect(await source.counts({ owner: null, cutoffAt: AT }, viewer(configurer, source))).toEqual({
      queue: 1,
      needsYou: 0,
      failed: 2,
      running: 1,
      queued: 0,
      paused: 0,
    });
  });

  it('offers retry and dismiss on a failed pass to those who run Discover, and explains it to a settings admin', () => {
    const { source } = makeSource();
    const row = { nativeId: '12', key: page().key, item: {} as never, run: page({ status: 'failed', finishedAt: LATER }) };
    expect(source.actions(row, viewer(configurer, source))).toEqual({ actions: ['retry', 'dismiss'], note: null });
    expect(source.actions(row, viewer(settingsAdmin, source))).toEqual({ actions: [], note: 'metadata-config' });
    const running = { ...row, run: page() };
    expect(source.actions(running, viewer(configurer, source))).toEqual({ actions: [], note: null });
  });

  it('retries a failed pass with a new pass of the same kind, started by the admin, and moves the old one out of Failed', async () => {
    const { source, runs, refresh } = makeSource();
    expect(await source.act('retry', ['12'], viewer(configurer, source))).toEqual([{ id: '12', outcome: 'done', status: 'failed' }]);
    expect(refresh.launch).toHaveBeenCalledWith('nightly', configurer.id, undefined);
    expect(runs.dismiss).toHaveBeenCalled();

    runs.findByIds.mockResolvedValue([page({ kind: 'slow', status: 'failed', finishedAt: LATER })]);
    await source.act('retry', ['12'], viewer(configurer, source));
    expect(refresh.launch).toHaveBeenLastCalledWith('slow', configurer.id, undefined);

    runs.findByIds.mockResolvedValue([page({ kind: 'source', source: 'apple-fr', status: 'failed', finishedAt: LATER })]);
    await source.act('retry', ['12'], viewer(configurer, source));
    expect(refresh.launch).toHaveBeenLastCalledWith('source', configurer.id, 'apple-fr');
  });

  it('keeps the failed pass in Failed when its retry starts nothing (a pass already running, or its sources off)', async () => {
    const { source, runs, refresh } = makeSource();
    refresh.launch.mockResolvedValue(false);
    expect(await source.act('retry', ['12'], viewer(configurer, source))).toEqual([{ id: '12', outcome: 'skipped', status: 'failed' }]);
    expect(runs.dismiss).not.toHaveBeenCalled();
  });

  it('answers an id past the integer range as not found without failing the rest of the batch', async () => {
    const { source, runs } = makeSource();
    expect(await source.act('dismiss', ['12', '9999999999'], viewer(configurer, source))).toEqual([
      { id: '12', outcome: 'done', status: 'failed' },
      { id: '9999999999', outcome: 'not-found', status: null },
    ]);
    expect(runs.findByIds).toHaveBeenCalledWith([12]);
  });

  it('skips a retry while another pass runs, and refuses one to a viewer who may not run Discover', async () => {
    const { source, refresh } = makeSource();
    refresh.launch.mockResolvedValue(false);
    expect(await source.act('retry', ['12'], viewer(configurer, source))).toEqual([{ id: '12', outcome: 'skipped', status: 'failed' }]);
    expect(await source.act('dismiss', ['12'], viewer(settingsAdmin, source))).toEqual([{ id: '12', outcome: 'refused', status: 'failed' }]);
    expect(await source.act('retry', ['12', 'x'], viewer(reader, source))).toEqual([
      { id: '12', outcome: 'not-found', status: null },
      { id: 'x', outcome: 'not-found', status: null },
    ]);
  });
});
