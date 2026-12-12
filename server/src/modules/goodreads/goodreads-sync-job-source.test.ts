import { describe, expect, it, vi } from 'vitest';
import { Permission } from '@bookorbit/types';

import type { GoodreadsSyncState } from './goodreads.repository';
import { GoodreadsSyncJobSource, goodreadsFailureCode, goodreadsSyncRows } from './goodreads-sync-job-source';

const NOW = Date.parse('2026-12-12T09:01:00.000Z');

const source = (id: string, overrides: Partial<GoodreadsSyncState['sources'][number]> = {}) => ({
  id,
  name: id === 'me' ? 'My shelves' : `Source ${id}`,
  addedAt: '2026-12-01T00:00:00.000Z',
  lastSyncedAt: '2026-12-12T06:00:00.000Z',
  lastError: null,
  lastErrorAt: null,
  startedAt: null,
  ...overrides,
});

const state = (overrides: Partial<GoodreadsSyncState> = {}): GoodreadsSyncState => ({
  userId: 7,
  userName: 'Reader',
  lastSyncedAt: '2026-12-12T06:00:05.000Z',
  syncRequestedAt: null,
  run: null,
  sources: [source('me'), source('list-9', { lastSyncedAt: '2026-12-12T06:00:05.000Z' })],
  counts: { me: 350, 'list-9': 6 },
  ...overrides,
});

function makeSource(states: GoodreadsSyncState[]) {
  const repo = {
    findSyncStates: vi.fn((userId: number | null) => Promise.resolve(states.filter((entry) => userId === null || entry.userId === userId))),
  };
  const goodreads = { requestSync: vi.fn(() => Promise.resolve({})), onSyncChange: null as ((userId: number) => void) | null };
  const changes = { notify: vi.fn() };
  const jobs = new GoodreadsSyncJobSource({ register: vi.fn() } as never, changes as never, repo as never, goodreads as never);
  jobs.onModuleInit();
  return { jobs, repo, goodreads, changes };
}

const query = (view: 'queue' | 'failed' | 'history', owner: { id: number; ownerless: boolean } | null = { id: 7, ownerless: true }) => ({
  view,
  owner,
  cutoffAt: new Date('2026-12-05T00:00:00Z'),
  after: null,
  typeIndex: 14,
  limit: 51,
});

const viewer = (id: number, all = false) => ({ user: { id } as never, access: { own: true, all } });

describe('goodreadsSyncRows', () => {
  it('shows each source read as completed, with how many books it holds', () => {
    const rows = goodreadsSyncRows(state());
    expect(rows.map((row) => [row.nativeId, row.status, row.item.done])).toEqual([
      ['7.me', 'completed', 350],
      ['7.list-9', 'completed', 6],
    ]);
    expect(rows[0]!.item.requester).toEqual({ id: 7, name: 'Reader' });
    expect(rows[0]!.item.finishedAt).toBe('2026-12-12T06:00:00.000Z');
  });

  it('queues every source after "Sync now", until the sync job picks the request up', () => {
    const asked = state({ syncRequestedAt: '2026-12-12T09:00:00.000Z' });
    const rows = goodreadsSyncRows(asked, NOW);
    expect(rows.map((row) => row.status)).toEqual(['queued', 'queued']);
    expect(rows[0]!.item).toMatchObject({ createdAt: '2026-12-12T09:00:00.000Z', startedAt: null, finishedAt: null });
    expect(rows[0]!.key).toEqual({ prefix: [1, 0], suffix: [Date.parse('2026-12-12T09:00:00.000Z') * 1000], id: '7.me' });
  });

  it('walks a run through queued, running and completed, one source at a time, for a scheduled run too', () => {
    const run = { startedAt: '2026-12-12T09:00:10.000Z', beatAt: '2026-12-12T09:00:10.000Z' };
    const running = state({ run });
    expect(goodreadsSyncRows(running, NOW).map((row) => row.status)).toEqual(['queued', 'queued']);

    running.sources[0]!.startedAt = '2026-12-12T09:00:11.000Z';
    const reading = goodreadsSyncRows(running, NOW);
    expect(reading.map((row) => row.status)).toEqual(['running', 'queued']);
    expect(reading[0]!.item.startedAt).toBe('2026-12-12T09:00:11.000Z');
    expect(reading[0]!.key.prefix).toEqual([0, 0]);

    running.sources[0]!.lastSyncedAt = '2026-12-12T09:00:40.000Z';
    running.sources[1]!.startedAt = '2026-12-12T09:00:41.000Z';
    expect(goodreadsSyncRows(running, NOW).map((row) => [row.status, row.item.done])).toEqual([
      ['completed', 350],
      ['running', null],
    ]);
  });

  it('stops showing a run that went silent as under way', () => {
    const run = { startedAt: '2026-12-12T08:00:00.000Z', beatAt: '2026-12-12T08:00:30.000Z' };
    const cut = state({ run, sources: [source('me', { startedAt: '2026-12-12T08:00:30.000Z' })] });
    expect(goodreadsSyncRows(cut, Date.parse('2026-12-12T08:10:00.000Z')).map((row) => row.status)).toEqual(['running']);
    expect(goodreadsSyncRows(cut, NOW).map((row) => row.status)).toEqual(['completed']);
  });

  it('queues a source followed a moment ago, and gives a source never read no row otherwise', () => {
    const fresh = source('user-5', { lastSyncedAt: null, addedAt: '2026-12-12T09:00:00.000Z' });
    expect(goodreadsSyncRows(state({ sources: [fresh], syncRequestedAt: '2026-12-12T09:00:00.000Z' }), NOW).map((row) => row.status)).toEqual([
      'queued',
    ]);
    expect(goodreadsSyncRows(state({ sources: [fresh] }), NOW)).toEqual([]);
  });

  it('shows a source the sync job could not read as failed, even while the others are still waiting', () => {
    const failing = source('list-9', { lastError: 'HTTP Error 403: Forbidden', lastErrorAt: '2026-12-12T09:00:30.000Z' });
    const rows = goodreadsSyncRows(state({ sources: [source('me'), failing], syncRequestedAt: '2026-12-12T09:00:00.000Z' }), NOW);
    expect(rows.map((row) => [row.status, row.item.reason, row.item.done])).toEqual([
      ['queued', null, null],
      ['failed', 'blocked', null],
    ]);
    expect(rows[1]!.item.finishedAt).toBe('2026-12-12T09:00:30.000Z');
  });

  it('dates a failure recorded before failures were dated by the last read', () => {
    const rows = goodreadsSyncRows(state({ sources: [source('me', { lastError: 'no shelves found' })] }));
    expect(rows[0]!.item.finishedAt).toBe('2026-12-12T06:00:00.000Z');
    expect(rows[0]!.item.reason).toBeNull();
  });

  it('names the failures it knows', () => {
    expect(goodreadsFailureCode('HTTP Error 429: Too Many Requests')).toBe('blocked');
    expect(goodreadsFailureCode('<urlopen error timed out>')).toBe('unreachable');
    expect(goodreadsFailureCode('something else')).toBeNull();
    expect(goodreadsFailureCode(null)).toBeNull();
  });
});

describe('GoodreadsSyncJobSource', () => {
  it('lets everyone see their own sync, and those who manage the server see all', () => {
    const { jobs } = makeSource([]);
    expect(jobs.access({ active: true, isSuperuser: false, permissions: [] } as never)).toEqual({ own: true, all: false });
    expect(jobs.access({ active: true, isSuperuser: false, permissions: [Permission.ManageAppSettings] } as never)).toEqual({ own: true, all: true });
    expect(jobs.access({ active: false, isSuperuser: true, permissions: [] } as never)).toEqual({ own: false, all: false });
  });

  it('lists the running source first, then the queued ones, and the ended ones in history, newest first', async () => {
    const far = '2999-01-01T00:00:00.000Z';
    const under = state({
      run: { startedAt: far, beatAt: far },
      sources: [source('me'), source('list-9', { startedAt: far }), source('user-5', { lastSyncedAt: '2999-01-01T00:00:20.000Z' })],
    });
    const { jobs } = makeSource([under]);
    expect((await jobs.list(query('queue'))).map((row) => [row.nativeId, row.status])).toEqual([
      ['7.list-9', 'running'],
      ['7.me', 'queued'],
    ]);
    expect((await jobs.list(query('history'))).map((row) => row.nativeId)).toEqual(['7.user-5']);

    const { jobs: ended } = makeSource([state()]);
    expect((await ended.list(query('history'))).map((row) => row.nativeId)).toEqual(['7.list-9', '7.me']);
    expect(await ended.list(query('failed'))).toEqual([]);
  });

  it('continues a page after the cursor and keeps to the limit', async () => {
    const { jobs } = makeSource([state()]);
    const [first] = await jobs.list({ ...query('history'), limit: 1 });
    expect(first!.nativeId).toBe('7.list-9');
    const rest = await jobs.list({ ...query('history'), after: { ...first!.key, typeIndex: 14 } });
    expect(rest.map((row) => row.nativeId)).toEqual(['7.me']);
  });

  it('reads one account for its owner and every account for a manager', async () => {
    const { jobs, repo } = makeSource([state(), state({ userId: 8, userName: 'Other' })]);
    expect((await jobs.list(query('history'))).every((row) => row.userId === 7)).toBe(true);
    expect(repo.findSyncStates).toHaveBeenLastCalledWith(7);
    expect((await jobs.list(query('history', null))).map((row) => row.userId).sort()).toEqual([7, 7, 8, 8]);
  });

  it('keeps a failure in Failed for a week, then in History', async () => {
    const recent = source('me', { lastError: 'HTTP Error 403', lastErrorAt: '2026-12-11T00:00:00.000Z' });
    const old = source('list-9', { lastError: 'HTTP Error 403', lastErrorAt: '2026-12-01T00:00:00.000Z' });
    const { jobs } = makeSource([state({ sources: [recent, old] })]);
    expect((await jobs.list(query('failed'))).map((row) => row.nativeId)).toEqual(['7.me']);
    expect((await jobs.list(query('history'))).map((row) => row.nativeId)).toEqual(['7.list-9']);
    expect(await jobs.counts({ owner: { id: 7, ownerless: true }, cutoffAt: new Date('2026-12-05T00:00:00Z') })).toMatchObject({
      failed: 1,
      running: 0,
      queue: 0,
    });
  });

  it('counts the queued and the running sources', async () => {
    const far = '2999-01-01T00:00:00.000Z';
    const { jobs } = makeSource([state({ run: { startedAt: far, beatAt: far }, sources: [source('me', { startedAt: far }), source('list-9')] })]);
    expect(await jobs.counts({ owner: { id: 7, ownerless: true }, cutoffAt: new Date('2026-12-05T00:00:00Z') })).toMatchObject({
      queue: 2,
      running: 1,
      queued: 1,
      failed: 0,
    });
  });

  it('names a row after its source and opens the Goodreads page', async () => {
    const { jobs } = makeSource([state()]);
    const rows = await jobs.list(query('history'));
    expect((await jobs.describe(rows)).get('7.me')).toEqual({ label: 'My shelves', byline: null, url: '/goodreads', image: null });
  });

  it('offers a retry on a failed source only, and the retry asks for a sync once', async () => {
    const failing = [
      source('me', { lastError: 'x', lastErrorAt: '2026-12-11T00:00:00.000Z' }),
      source('list-9', { lastError: 'x', lastErrorAt: '2026-12-11T00:00:00.000Z' }),
    ];
    const { jobs, goodreads } = makeSource([state({ sources: failing }), state({ userId: 8 })]);
    const rows = await jobs.list(query('failed'));
    expect(jobs.actions(rows[0]!)).toEqual({ actions: ['retry'], note: null });
    expect(jobs.actions((await jobs.list(query('history', { id: 8, ownerless: false })))[0]!)).toEqual({ actions: [], note: null });

    const results = await jobs.act('retry', ['7.me', '7.list-9', '8.me', '9.me', 'nonsense'], viewer(7));
    expect(results.map((result) => result.outcome)).toEqual(['done', 'done', 'not-found', 'not-found', 'not-found']);
    expect(goodreads.requestSync).toHaveBeenCalledTimes(1);
    expect(goodreads.requestSync).toHaveBeenCalledWith(7);
    expect((await jobs.act('retry', ['8.me'], viewer(7, true)))[0]).toEqual({ id: '8.me', outcome: 'refused', status: 'completed' });
    expect((await jobs.act('cancel', ['7.me'], viewer(7)))[0]!.outcome).toBe('refused');
  });

  it('tells the Jobs area when a sync is asked for or reported', () => {
    const { goodreads, changes, jobs } = makeSource([]);
    goodreads.onSyncChange!(7);
    expect(changes.notify).toHaveBeenCalledWith({ type: 'goodreads-sync', ownerId: 7, state: true });
    jobs.onModuleDestroy();
    expect(goodreads.onSyncChange).toBeNull();
  });
});
