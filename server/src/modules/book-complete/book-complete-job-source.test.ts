import { describe, expect, it, vi } from 'vitest';
import { Permission } from '@bookorbit/types';

import { BookCompleteJobSource } from './book-complete-job-source';
import { completionJobStatus } from './completion-job-states';
import type { CompletionJobPageRow } from './book-completion-jobs.repository';

const NOW = new Date('2026-12-10T12:00:00Z');

function row(overrides: Partial<CompletionJobPageRow> = {}): CompletionJobPageRow {
  return {
    id: 3,
    userId: 7,
    title: 'Dune',
    ebookRequestId: 11,
    audiobookRequestId: null,
    ebookBookId: null,
    audiobookBookId: 20,
    state: 'waiting',
    reason: null,
    readAlongJobId: null,
    bothLandedAt: null,
    createdAt: new Date('2026-12-09T12:00:00Z'),
    updatedAt: new Date('2026-12-10T11:00:00Z'),
    dismissedAt: null,
    requesterName: 'Mira',
    key: { prefix: [0, 0], suffix: [1], id: 3 },
    ...overrides,
  } as CompletionJobPageRow;
}

function makeSource(rows: CompletionJobPageRow[]) {
  const jobs = {
    pageForJobs: vi.fn(() => Promise.resolve(rows)),
    countForJobs: vi.fn(() => Promise.resolve({ running: 2, needsYou: 4, failed: 1 })),
    findByIds: vi.fn(() => Promise.resolve(rows)),
  };
  const subjects = {
    describe: vi.fn((ids: readonly number[]) =>
      Promise.resolve(
        new Map(ids.filter((id) => id !== 99).map((id) => [id, { label: `Book ${id}`, byline: null, url: `/book/${id}`, image: null }])),
      ),
    ),
  };
  const registry = { register: vi.fn() };
  const completions = {
    cancel: vi.fn((id: number) => Promise.resolve(row({ id, state: 'cancelled' }))),
    retry: vi.fn((id: number) => Promise.resolve(row({ id, state: 'pairing' }))),
    dismiss: vi.fn((id: number) => Promise.resolve(row({ id, state: 'failed', dismissedAt: NOW }))),
  };
  const source = new BookCompleteJobSource(registry as never, jobs as never, subjects as never, completions as never);
  source.now = () => NOW.getTime();
  return { source, jobs, subjects, registry, completions };
}

const user = (permissions: Permission[], id = 7) => ({ id, active: true, isSuperuser: false, permissions }) as never;
const viewerOf = (permissions: Permission[], id = 7, all = false) => ({ user: user(permissions, id), access: { own: true, all } });
const QUERY = { view: 'queue' as const, owner: { id: 7, ownerless: false }, cutoffAt: new Date(0), after: null, typeIndex: 12, limit: 51 };

describe('BookCompleteJobSource', () => {
  it('registers itself with the Jobs area', () => {
    const { source, registry } = makeSource([]);
    source.onModuleInit();
    expect(registry.register).toHaveBeenCalledWith(source);
  });

  it('lets anyone who requests books see their own, and request managers everyone', () => {
    const { source } = makeSource([]);
    expect(source.access(user([Permission.BookRequestAccess]))).toEqual({ own: true, all: false });
    expect(source.access(user([Permission.ManageBookRequests]))).toEqual({ own: false, all: true });
    expect(source.access(user([]))).toEqual({ own: false, all: false });
  });

  it('lists a complete under way as running, with its step and requester', async () => {
    const { source, jobs } = makeSource([row()]);
    const [listed] = await source.list(QUERY);
    expect(jobs.pageForJobs).toHaveBeenCalledWith(expect.objectContaining({ view: 'queue', owner: { id: 7 }, typeIndex: 12, limit: 51 }));
    expect(listed!.nativeId).toBe('3');
    expect(listed!.item).toMatchObject({ status: 'running', phase: 'waiting', requester: { id: 7, name: 'Mira' }, finishedAt: null, reason: null });
  });

  it('names the requests of an open complete, so the page can show their downloads live; an ended one names none', async () => {
    const { source } = makeSource([
      row({ audiobookRequestId: 12 }),
      row({ id: 4, state: 'attention', reason: 'NO_PLAIN_EPUB' }),
      row({ id: 5, state: 'ready' }),
    ]);
    const [running, needsYou, ready] = await source.list(QUERY);
    expect(running!.item.extra).toEqual({ ebookRequestId: 11, audiobookRequestId: 12 });
    expect(needsYou!.item.extra).toEqual({ ebookRequestId: 11 });
    expect(ready!.item.extra).toBeNull();
  });

  it('lists a stopped complete as failed with the code of its reason, and a ready one as completed', async () => {
    const { source } = makeSource([row({ id: 4, state: 'failed', reason: 'PAIR_REFUSED: no rights' }), row({ id: 5, state: 'ready' })]);
    const [failed, ready] = await source.list({ ...QUERY, view: 'failed' });
    expect(failed!.item).toMatchObject({ status: 'failed', reason: 'PAIR_REFUSED', phase: null, finishedAt: '2026-12-10T11:00:00.000Z' });
    expect(ready!.item).toMatchObject({ status: 'completed', reason: null, finishedAt: '2026-12-10T11:00:00.000Z' });
  });

  it('dates a stop nobody fixed within the month from the day it gave up, not from its last change', async () => {
    const createdAt = new Date('2026-11-01T00:00:00Z');
    const { source } = makeSource([
      row({ id: 7, state: 'attention', reason: 'NO_PLAIN_EPUB', createdAt, updatedAt: new Date('2026-11-02T00:00:00Z') }),
    ]);
    const [lapsed] = await source.list({ ...QUERY, view: 'failed' });
    expect(lapsed!.item).toMatchObject({ status: 'failed', reason: 'NO_PLAIN_EPUB', finishedAt: '2026-12-01T00:00:00.000Z' });
  });

  it('asks a person for a read-along to review and for a stop they can fix', async () => {
    const { source } = makeSource([row({ state: 'review' }), row({ id: 6, state: 'attention', reason: 'NO_PLAIN_EPUB' })]);
    const [review, attention] = await source.list({ ...QUERY, view: 'needs-you' });
    expect(review!.item).toMatchObject({ status: 'needs-you', reason: 'review', finishedAt: null });
    expect(attention!.item).toMatchObject({ status: 'needs-you', reason: 'NO_PLAIN_EPUB', finishedAt: null });
  });

  it('counts the running ones, the ones that need a person and the failed ones', async () => {
    const { source, jobs } = makeSource([]);
    expect(await source.counts({ owner: { id: 7, ownerless: false }, cutoffAt: new Date(5) })).toEqual({
      queue: 2,
      needsYou: 4,
      failed: 1,
      running: 2,
      queued: 0,
      paused: 0,
    });
    expect(jobs.countForJobs).toHaveBeenCalledWith({ id: 7 }, new Date(5));
  });

  it('names the book the viewer may open, else the request', async () => {
    const { source, subjects } = makeSource([]);
    const viewer = viewerOf([Permission.BookRequestAccess]);
    const described = await source.describe(
      [
        { nativeId: '3', key: row().key, completion: row(), item: {} as never },
        { nativeId: '4', key: row().key, completion: row({ id: 4, audiobookBookId: null }), item: {} as never },
        { nativeId: '5', key: row().key, completion: row({ id: 5, audiobookBookId: 99, ebookRequestId: null }), item: {} as never },
      ],
      viewer,
    );
    expect(subjects.describe).toHaveBeenCalledWith([20, 99], { user: viewer.user, manages: false });
    expect(described.get('3')).toMatchObject({ label: 'Book 20', url: '/book/20' });
    expect(described.get('4')).toMatchObject({ label: 'Dune', url: '/requests/11' });
    expect(described.get('5')).toMatchObject({ label: 'Dune', url: null });
  });

  it('offers each action only in the state it applies to, and only to the owner or a request manager', () => {
    const { source } = makeSource([]);
    const owner = viewerOf([Permission.BookRequestAccess]);
    const listed = (completion: CompletionJobPageRow) => ({ nativeId: String(completion.id), key: completion.key, completion, item: {} as never });
    expect(source.actions(listed(row()), owner).actions).toEqual(['cancel']);
    expect(source.actions(listed(row({ state: 'attention' })), owner).actions).toEqual(['cancel', 'retry']);
    expect(source.actions(listed(row({ state: 'review' })), owner).actions).toEqual(['cancel']);
    expect(source.actions(listed(row({ state: 'failed' })), owner).actions).toEqual(['dismiss']);
    expect(source.actions(listed(row({ state: 'failed', dismissedAt: NOW })), owner).actions).toEqual([]);
    expect(source.actions(listed(row({ state: 'ready' })), owner).actions).toEqual([]);
    expect(source.actions(listed(row({ state: 'cancelled' })), owner).actions).toEqual([]);
    expect(source.actions(listed(row()), viewerOf([Permission.BookRequestAccess], 8)).actions).toEqual([]);
    expect(source.actions(listed(row()), viewerOf([Permission.ManageBookRequests], 8, true)).actions).toEqual(['cancel']);
  });

  it('cancels, retries and dismisses through the service, and hides another account', async () => {
    const running = makeSource([row()]);
    expect(await running.source.act('cancel', ['3', 'x'], viewerOf([Permission.BookRequestAccess], 8))).toEqual([
      { id: '3', outcome: 'not-found', status: null },
      { id: 'x', outcome: 'not-found', status: null },
    ]);
    expect(running.completions.cancel).not.toHaveBeenCalled();
    const owner = viewerOf([Permission.BookRequestAccess]);
    expect(await running.source.act('cancel', ['3'], owner)).toEqual([{ id: '3', outcome: 'done', status: 'cancelled' }]);
    expect(running.completions.cancel).toHaveBeenCalledWith(3, owner.user);
    expect(await running.source.act('dismiss', ['3'], owner)).toEqual([{ id: '3', outcome: 'skipped', status: 'running' }]);

    const stopped = makeSource([row({ state: 'attention' })]);
    expect(await stopped.source.act('retry', ['3'], viewerOf([Permission.ManageBookRequests], 8, true))).toEqual([
      { id: '3', outcome: 'done', status: 'running' },
    ]);
    expect(stopped.completions.retry).toHaveBeenCalledWith(3);

    const failed = makeSource([row({ state: 'failed' })]);
    expect(await failed.source.act('dismiss', ['3'], owner)).toEqual([{ id: '3', outcome: 'done', status: 'failed' }]);
    failed.completions.dismiss.mockResolvedValueOnce(null as never);
    expect(await failed.source.act('dismiss', ['3'], owner)).toEqual([{ id: '3', outcome: 'skipped', status: 'failed' }]);
    failed.completions.dismiss.mockRejectedValueOnce(new Error('db down'));
    expect(await failed.source.act('dismiss', ['3'], owner)).toEqual([{ id: '3', outcome: 'error', status: 'failed' }]);
  });
});

describe('completionJobStatus', () => {
  const now = NOW.getTime();
  it('maps every state of a complete', () => {
    for (const state of ['waiting', 'linking', 'pairing', 'building'] as const) expect(completionJobStatus(row({ state }), now)).toBe('running');
    expect(completionJobStatus(row({ state: 'review' }), now)).toBe('needs-you');
    expect(completionJobStatus(row({ state: 'attention' }), now)).toBe('needs-you');
    expect(completionJobStatus(row({ state: 'ready' }), now)).toBe('completed');
    expect(completionJobStatus(row({ state: 'failed' }), now)).toBe('failed');
    expect(completionJobStatus(row({ state: 'cancelled' }), now)).toBe('cancelled');
  });

  it('reads a stop nobody fixed within the month as failed', () => {
    expect(completionJobStatus(row({ state: 'attention', createdAt: new Date('2026-11-01T00:00:00Z') }), now)).toBe('failed');
    expect(completionJobStatus(row({ state: 'review', createdAt: new Date('2026-11-01T00:00:00Z') }), now)).toBe('needs-you');
  });
});
