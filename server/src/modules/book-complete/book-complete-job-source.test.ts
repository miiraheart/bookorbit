import { describe, expect, it, vi } from 'vitest';
import { Permission, type BookCompletion } from '@bookorbit/types';

import { BookCompleteJobSource, completionJobStatus, completionPercent } from './book-complete-job-source';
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
    requesterName: 'Mira',
    key: { prefix: [0, 0], suffix: [1], id: 3 },
    ...overrides,
  };
}

function presented(overrides: Partial<BookCompletion> = {}): BookCompletion {
  return {
    id: 3,
    title: 'Dune',
    state: 'waiting',
    ebook: { requestId: 11, status: 'downloading', bookId: null, download: { status: 'downloading', percent: 42 } },
    audiobook: { requestId: null, status: null, bookId: 20, download: null },
    paired: false,
    readAlong: 'none',
    readAlongJobId: null,
    readAlongStage: null,
    readAlongPercent: null,
    reason: null,
    updatedAt: '2026-12-10T11:00:00.000Z',
    ...overrides,
  };
}

function makeSource(rows: CompletionJobPageRow[], completions: BookCompletion[]) {
  const jobs = {
    pageForJobs: vi.fn(() => Promise.resolve(rows)),
    countForJobs: vi.fn(() => Promise.resolve({ queue: 3, failed: 1, running: 2 })),
    findByIds: vi.fn(() => Promise.resolve(rows)),
  };
  const service = { present: vi.fn(() => Promise.resolve(completions)) };
  const source = new BookCompleteJobSource({ register: vi.fn() } as never, jobs as never, service as never);
  source.now = () => NOW.getTime();
  return { source, jobs };
}

const user = (permissions: Permission[], id = 7) => ({ id, active: true, isSuperuser: false, permissions }) as never;
const QUERY = { view: 'queue' as const, owner: { id: 7, ownerless: false }, cutoffAt: new Date(0), after: null, typeIndex: 12, limit: 51 };

describe('BookCompleteJobSource', () => {
  it('lets anyone who requests books see their own, and request managers everyone', () => {
    const { source } = makeSource([], []);
    expect(source.access(user([Permission.BookRequestAccess]))).toEqual({ own: true, all: false });
    expect(source.access(user([Permission.ManageBookRequests]))).toEqual({ own: false, all: true });
  });

  it('lists a complete under way with its halves, its step and the furthest download', async () => {
    const { source, jobs } = makeSource([row()], [presented()]);
    const [listed] = await source.list(QUERY);
    expect(jobs.pageForJobs).toHaveBeenCalledWith(expect.objectContaining({ owner: { id: 7 } }));
    expect(listed!.item).toMatchObject({ status: 'running', phase: 'waiting', percent: 42, requester: { id: 7, name: 'Mira' }, finishedAt: null });
    expect(listed!.item.extra?.completion?.ebook.download?.percent).toBe(42);
  });

  it('names the book once a half is on the shelf, otherwise the request', async () => {
    const { source } = makeSource([], []);
    const subjects = await source.describe([
      { nativeId: '3', key: row().key, completion: row(), item: {} as never },
      { nativeId: '4', key: row().key, completion: row({ id: 4, audiobookBookId: null }), item: {} as never },
    ]);
    expect(subjects.get('3')?.url).toBe('/book/20');
    expect(subjects.get('4')?.url).toBe('/requests/11');
  });

  it('counts what waits on a person as queued', async () => {
    const { source } = makeSource([], []);
    expect(await source.counts({ owner: { id: 7, ownerless: false }, cutoffAt: new Date(0) })).toMatchObject({
      queue: 3,
      running: 2,
      queued: 1,
      failed: 1,
    });
  });

  it('refuses every action on the viewer own complete and hides another account', async () => {
    const { source } = makeSource([row()], []);
    const viewer = { user: user([Permission.BookRequestAccess], 8), access: { own: true, all: false } };
    expect(await source.act('cancel', ['3'], viewer)).toEqual([{ id: '3', outcome: 'not-found', status: null }]);
    const owner = { user: user([Permission.BookRequestAccess]), access: { own: true, all: false } };
    expect(await source.act('cancel', ['3'], owner)).toEqual([{ id: '3', outcome: 'refused', status: 'running' }]);
  });
});

describe('completionJobStatus', () => {
  it('maps each state, and an abandoned open one to cancelled', () => {
    const now = NOW.getTime();
    expect(completionJobStatus(row({ state: 'building' }), now)).toBe('running');
    expect(completionJobStatus(row({ state: 'review' }), now)).toBe('queued');
    expect(completionJobStatus(row({ state: 'ready' }), now)).toBe('completed');
    expect(completionJobStatus(row({ state: 'attention' }), now)).toBe('failed');
    expect(completionJobStatus(row({ createdAt: new Date('2026-10-01T00:00:00Z') }), now)).toBe('cancelled');
  });
});

describe('completionPercent', () => {
  it('follows the read-along while it builds', () => {
    expect(completionPercent(presented({ state: 'building', readAlongPercent: 60 }))).toBe(60);
    expect(completionPercent(presented({ ebook: { requestId: 11, status: 'approved', bookId: null, download: null } }))).toBeNull();
  });
});
