import { describe, expect, it, vi } from 'vitest';
import { Permission } from '@bookorbit/types';

import type { BulkJobPageRow } from './book-request-bulk-jobs.repository';
import { BulkRequestJobSource } from './bulk-request-job-source';

function batch(overrides: Partial<BulkJobPageRow> = {}): BulkJobPageRow {
  return {
    id: 4,
    userId: 7,
    action: 'complete',
    stoppedReason: null,
    status: 'running',
    createdAt: new Date('2026-12-10T10:00:00Z'),
    startedAt: new Date('2026-12-10T10:00:05Z'),
    finishedAt: null,
    requesterName: 'Mira',
    total: 10,
    done: 3,
    failedBooks: 0,
    key: { prefix: [0, 0], suffix: [1], id: 4 },
    ...overrides,
  };
}

function makeSource(rows: BulkJobPageRow[]) {
  const jobs = {
    pageForJobs: vi.fn(() => Promise.resolve(rows)),
    countForJobs: vi.fn(() => Promise.resolve({ running: 1, queued: 2, failed: 3 })),
  };
  const batches = { findBatchesByIds: vi.fn(() => Promise.resolve(rows)) };
  const bulk = { cancel: vi.fn((id: number) => Promise.resolve(batch({ id, status: 'cancelled', stoppedReason: 'cancelled' }))) };
  const registry = { register: vi.fn() };
  const source = new BulkRequestJobSource(registry as never, jobs as never, batches as never, bulk as never);
  return { source, jobs, bulk, registry };
}

const user = (permissions: Permission[], id = 7) => ({ id, active: true, isSuperuser: false, permissions }) as never;
const viewerOf = (permissions: Permission[], id = 7, all = false) => ({ user: user(permissions, id), access: { own: true, all } });
const QUERY = { view: 'queue' as const, owner: { id: 7, ownerless: false }, cutoffAt: new Date(0), after: null, typeIndex: 13, limit: 51 };
const listed = (row: BulkJobPageRow) => ({ nativeId: String(row.id), key: row.key, batch: row, item: {} as never });

describe('BulkRequestJobSource', () => {
  it('registers itself and opens to requesters for their own batches, to request managers for all', () => {
    const { source, registry } = makeSource([]);
    source.onModuleInit();
    expect(registry.register).toHaveBeenCalledWith(source);
    expect(source.access(user([Permission.BookRequestAccess]))).toEqual({ own: true, all: false });
    expect(source.access(user([Permission.ManageBookRequests]))).toEqual({ own: false, all: true });
  });

  it('lists a running batch with how many books it has asked for', async () => {
    const { source, jobs } = makeSource([batch()]);
    const [row] = await source.list(QUERY);
    expect(jobs.pageForJobs).toHaveBeenCalledWith(expect.objectContaining({ view: 'queue', owner: { id: 7 }, typeIndex: 13 }));
    expect(row!.item).toMatchObject({
      kind: 'complete',
      status: 'running',
      done: 3,
      total: 10,
      phase: null,
      startedAt: '2026-12-10T10:00:05.000Z',
      finishedAt: null,
      requester: { id: 7, name: 'Mira' },
      extra: null,
    });
  });

  it('shows each end: queued, cancelling, completed with failed books, stopped at the limit, cancelled', async () => {
    const { source } = makeSource([
      batch({ id: 1, status: 'queued', startedAt: null }),
      batch({ id: 2, status: 'running', stoppedReason: 'cancelled' }),
      batch({ id: 3, status: 'completed', finishedAt: new Date('2026-12-10T11:00:00Z'), failedBooks: 2, done: 10 }),
      batch({ id: 5, status: 'failed', stoppedReason: 'selfServeLimit', finishedAt: new Date('2026-12-10T11:00:00Z') }),
      batch({ id: 6, status: 'cancelled', stoppedReason: 'cancelled', finishedAt: new Date('2026-12-10T11:00:00Z') }),
    ]);
    const items = (await source.list(QUERY)).map((row) => row.item);
    expect(items[0]).toMatchObject({ status: 'queued', startedAt: null });
    expect(items[1]).toMatchObject({ status: 'running', phase: 'cancelling' });
    expect(items[2]).toMatchObject({ status: 'completed', reason: null, extra: { failed: 2 }, finishedAt: '2026-12-10T11:00:00.000Z' });
    expect(items[3]).toMatchObject({ status: 'failed', reason: 'selfServeLimit' });
    expect(items[4]).toMatchObject({ status: 'cancelled', reason: null });
  });

  it('counts running and waiting batches as the queue', async () => {
    const { source, jobs } = makeSource([]);
    expect(await source.counts({ owner: null, cutoffAt: new Date(9) })).toEqual({
      queue: 3,
      needsYou: 0,
      failed: 3,
      running: 1,
      queued: 2,
      paused: 0,
    });
    expect(jobs.countForJobs).toHaveBeenCalledWith(null, new Date(9));
  });

  it('offers cancel to the owner or a manager while the batch waits or runs', () => {
    const { source } = makeSource([]);
    const owner = viewerOf([Permission.BookRequestAccess]);
    expect(source.actions(listed(batch()), owner).actions).toEqual(['cancel']);
    expect(source.actions(listed(batch({ status: 'queued' })), owner).actions).toEqual(['cancel']);
    expect(source.actions(listed(batch({ stoppedReason: 'cancelled' })), owner).actions).toEqual([]);
    expect(source.actions(listed(batch({ status: 'completed' })), owner).actions).toEqual([]);
    expect(source.actions(listed(batch()), viewerOf([Permission.BookRequestAccess], 8)).actions).toEqual([]);
    expect(source.actions(listed(batch()), viewerOf([Permission.ManageBookRequests], 8, true)).actions).toEqual(['cancel']);
  });

  it('cancels through the service, skips what cannot be cancelled and hides another account', async () => {
    const running = makeSource([batch()]);
    expect(await running.source.act('cancel', ['4', 'nope'], viewerOf([Permission.BookRequestAccess], 8))).toEqual([
      { id: '4', outcome: 'not-found', status: null },
      { id: 'nope', outcome: 'not-found', status: null },
    ]);
    const owner = viewerOf([Permission.BookRequestAccess]);
    expect(await running.source.act('dismiss', ['4'], owner)).toEqual([{ id: '4', outcome: 'skipped', status: 'running' }]);
    expect(await running.source.act('cancel', ['4'], owner)).toEqual([{ id: '4', outcome: 'done', status: 'cancelled' }]);
    expect(running.bulk.cancel).toHaveBeenCalledWith(4, owner.user);
    running.bulk.cancel.mockRejectedValueOnce(new Error('db down'));
    expect(await running.source.act('cancel', ['4'], owner)).toEqual([{ id: '4', outcome: 'error', status: 'running' }]);

    const ended = makeSource([batch({ status: 'completed' })]);
    expect(await ended.source.act('cancel', ['4'], owner)).toEqual([{ id: '4', outcome: 'skipped', status: 'completed' }]);
    expect(ended.bulk.cancel).not.toHaveBeenCalled();
  });
});
