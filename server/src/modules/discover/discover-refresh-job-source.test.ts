import { describe, expect, it, vi } from 'vitest';
import { Permission, type DiscoverRefreshStatus } from '@bookorbit/types';

import { DiscoverRefreshJobSource, discoverRunRow } from './discover-refresh-job-source';

const RUNNING: DiscoverRefreshStatus = {
  running: true,
  startedAt: '2026-12-10T02:00:00.000Z',
  finishedAt: null,
  requests: 10,
  feedsOk: 4,
  feedsFailed: 0,
  stopReason: null,
};

function makeSource(status: DiscoverRefreshStatus) {
  const refresh = { status: vi.fn(() => status), onRunChange: null as (() => void) | null };
  const changes = { notify: vi.fn() };
  const source = new DiscoverRefreshJobSource({ register: vi.fn() } as never, changes as never, refresh as never);
  source.onModuleInit();
  return { source, refresh, changes };
}

const query = (view: 'queue' | 'failed' | 'history', ownerless = true) => ({
  view,
  owner: { id: 1, ownerless },
  cutoffAt: new Date('2026-12-05T00:00:00Z'),
  after: null,
  typeIndex: 13,
  limit: 51,
});

describe('DiscoverRefreshJobSource', () => {
  it('is seen only by those who manage Discover', () => {
    const { source } = makeSource(RUNNING);
    expect(source.access({ active: true, isSuperuser: false, permissions: [Permission.ManageMetadataConfig] } as never)).toEqual({
      own: false,
      all: true,
    });
    expect(source.access({ active: true, isSuperuser: false, permissions: [] } as never)).toEqual({ own: false, all: false });
  });

  it('says when a run starts or ends', () => {
    const { refresh, changes } = makeSource(RUNNING);
    refresh.onRunChange?.();
    expect(changes.notify).toHaveBeenCalledWith({ type: 'discover-refresh', ownerId: null, state: true });
  });

  it('lists the run going on in the queue with the lists read so far', async () => {
    const { source } = makeSource(RUNNING);
    const rows = await source.list(query('queue'));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.item).toMatchObject({ status: 'running', done: 4, requester: null });
    expect(await source.list(query('history'))).toEqual([]);
    expect(await source.list(query('queue', false))).toEqual([]);
  });

  it('puts a stopped run in Failed and a finished one in History', async () => {
    const stopped = makeSource({ ...RUNNING, running: false, finishedAt: '2026-12-10T03:00:00.000Z', stopReason: 'paused' }).source;
    expect((await stopped.list(query('failed')))[0]!.item.status).toBe('failed');
    const done = makeSource({ ...RUNNING, running: false, finishedAt: '2026-12-10T03:00:00.000Z', feedsFailed: 2 }).source;
    const [row] = await done.list(query('history'));
    expect(row!.item).toMatchObject({ status: 'completed', extra: { failed: 2 } });
    expect(await done.counts({ owner: null, cutoffAt: new Date(0) })).toMatchObject({ queue: 0, failed: 0 });
  });

  it('has no row before the first run', () => {
    expect(discoverRunRow({ ...RUNNING, running: false, startedAt: null })).toBeNull();
  });

  it('leaves out a row the cursor has already passed', async () => {
    const { source } = makeSource(RUNNING);
    const [row] = await source.list(query('queue'));
    expect(await source.list({ ...query('queue'), after: { ...row!.key, typeIndex: 13 } })).toEqual([]);
  });
});
