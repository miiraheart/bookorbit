import { describe, expect, it, vi } from 'vitest';
import { Permission } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { JobViewer, SourceListQuery } from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { BookLevelsJobSource } from './book-levels-job-source';
import type { BookLevelRunPageRow, BookLevelsRepository } from './book-levels.repository';
import type { BookLevelsService } from './book-levels.service';

function user(id: number, permissions: Permission[] = [], isSuperuser = false): RequestUser {
  return { id, active: true, isSuperuser, permissions } as unknown as RequestUser;
}

const manager = user(2, [Permission.ManageMetadataConfig]);
const reader = user(7, [Permission.LibraryEditMetadata]);
const AT = new Date('2026-12-18T12:00:00.000Z');

function page(change: Partial<BookLevelRunPageRow> = {}): BookLevelRunPageRow {
  return {
    id: 5,
    kind: 'measure',
    trigger: 'manual',
    status: 'running',
    phase: 'measuring',
    requestedByUserId: manager.id,
    retryOfRunId: null,
    lexiconId: null,
    formsImported: null,
    lemmasImported: null,
    errorCode: null,
    totalBooks: 0,
    processedBooks: 0,
    measuredBooks: 0,
    skippedBooks: 0,
    failedBooks: 0,
    cancelRequestedAt: null,
    createdAt: AT,
    startedAt: AT,
    heartbeatAt: AT,
    finishedAt: null,
    dismissedAt: null,
    requesterName: 'Owner',
    key: { prefix: [0, 0], suffix: [1], id: 5 },
    ...change,
  };
}

function makeSource(rows: BookLevelRunPageRow[] = [page()]) {
  const repo = {
    pageForJobs: vi.fn(() => Promise.resolve(rows)),
    countForJobs: vi.fn(() => Promise.resolve({ running: 1, queued: 1, needsYou: 1, failed: 2 })),
    findByIds: vi.fn((ids: number[]) => Promise.resolve(rows.filter((row) => ids.includes(row.id)))),
  };
  const levels = {
    cancel: vi.fn((id: number) => Promise.resolve({ ...page({ id }), status: 'cancelled' })),
    dismiss: vi.fn(() => Promise.resolve(page({ status: 'failed', dismissedAt: AT }))),
    request: vi.fn(() => Promise.resolve(page({ id: 6, status: 'queued' }))),
  };
  const source = new BookLevelsJobSource(new JobSourceRegistry(), repo as unknown as BookLevelsRepository, levels as unknown as BookLevelsService);
  return { source, repo, levels };
}

const viewer = (who: RequestUser, source: BookLevelsJobSource): JobViewer => ({ user: who, access: source.access(who) });
const query = (change: Partial<SourceListQuery> = {}): SourceListQuery => ({
  view: 'queue',
  owner: null,
  cutoffAt: AT,
  after: null,
  typeIndex: 13,
  limit: 20,
  ...change,
});

describe('BookLevelsJobSource', () => {
  it('shows the server work to those who manage the levels, and to nobody else', () => {
    const { source } = makeSource();
    expect(source.access(manager)).toEqual({ own: false, all: true });
    expect(source.access(user(1, [], true))).toEqual({ own: false, all: true });
    expect(source.access(reader)).toEqual({ own: false, all: false });
    expect(source.access(user(3, [Permission.ManageAppSettings]))).toEqual({ own: false, all: true });
  });

  it('lists runs only in reads that cover ownerless work, with the cursor passed through', async () => {
    const { source, repo } = makeSource();
    const after = { prefix: [0, 0], suffix: [9], id: 3, typeIndex: 13 };

    const importing = makeSource([page({ kind: 'import', phase: 'lexicon' })]);
    const [row] = await importing.source.list(query({ view: 'failed', after, owner: { id: 2, ownerless: true } }));
    expect(importing.repo.pageForJobs).toHaveBeenCalledWith({ view: 'failed', cutoffAt: AT, after, typeIndex: 13, limit: 20 });
    expect(row!.item).toMatchObject({
      kind: 'import',
      status: 'running',
      phase: 'lexicon',
      done: null,
      total: null,
      extra: null,
      requester: { id: 2, name: 'Owner' },
    });

    const imported = makeSource([
      page({ kind: 'import', status: 'completed', formsImported: 142694, lemmasImported: 46947, finishedAt: AT }),
      page({ id: 6, kind: 'import', status: 'completed', formsImported: 0, lemmasImported: 0, finishedAt: AT }),
    ]);
    const [stored, unchanged] = await imported.source.list(query({ view: 'history' }));
    expect(stored!.item).toMatchObject({ kind: 'import', done: null, total: null, extra: { imported: 142694 } });
    expect(unchanged!.item.extra).toEqual({ imported: 0 });
    expect(repo.pageForJobs).not.toHaveBeenCalled();

    const measuring = makeSource([page({ phase: 'measuring', totalBooks: 40, processedBooks: 12, failedBooks: 2 })]);
    const [progress] = await measuring.source.list(query());
    expect(progress!.item).toMatchObject({ kind: 'measure', phase: 'measuring', done: 12, total: 40, extra: { failed: 2 } });

    expect(await source.list(query({ owner: { id: 2, ownerless: false } }))).toEqual([]);
    expect(await source.counts({ owner: { id: 2, ownerless: false }, cutoffAt: AT })).toMatchObject({ queue: 0, needsYou: 0, failed: 0 });
    expect(await source.counts({ owner: null, cutoffAt: AT })).toEqual({ queue: 2, needsYou: 1, failed: 2, running: 1, queued: 1, paused: 0 });
  });

  it('gives a waiting run its reason, and no phase once it ended', async () => {
    const { source } = makeSource([
      page({ status: 'needs-you', errorCode: 'lexicon-not-imported' }),
      page({ id: 8, status: 'failed', errorCode: 'interrupted', finishedAt: AT }),
    ]);
    const [waiting, failed] = await source.list(query({ view: 'needs-you' }));
    expect(waiting!.item).toMatchObject({ status: 'needs-you', reason: 'lexicon-not-imported', phase: null, finishedAt: null });
    expect(failed!.item).toMatchObject({ status: 'failed', reason: 'interrupted', finishedAt: AT.toISOString() });
  });

  it('offers cancel on a waiting run or a running measure, never a running import; retry and dismiss on a failed one', () => {
    const { source } = makeSource();
    const asManager = viewer(manager, source);
    const actionsOf = (change: Partial<BookLevelRunPageRow>) =>
      source.actions({ nativeId: '5', key: page().key, run: page(change), item: {} as never }, asManager).actions;
    expect(actionsOf({ status: 'queued' })).toEqual(['cancel']);
    expect(actionsOf({ status: 'needs-you' })).toEqual(['cancel', 'retry']);
    expect(actionsOf({ status: 'failed' })).toEqual(['retry', 'dismiss']);
    expect(actionsOf({ status: 'failed', dismissedAt: AT })).toEqual([]);
    expect(actionsOf({ status: 'running' })).toEqual(['cancel']);
    expect(actionsOf({ status: 'running', cancelRequestedAt: AT })).toEqual([]);
    expect(actionsOf({ kind: 'import', phase: 'lexicon', status: 'running' })).toEqual([]);
    expect(actionsOf({ kind: 'import', status: 'queued' })).toEqual(['cancel']);
    expect(
      source.actions({ nativeId: '5', key: page().key, run: page({ status: 'failed' }), item: {} as never }, viewer(reader, source)).actions,
    ).toEqual([]);
  });

  it('retries a failed run as a new run of its kind and takes it out of Failed; a waiting run is asked again in place', async () => {
    const failed = makeSource([page({ kind: 'import', status: 'failed' })]);
    expect(await failed.source.act('retry', ['5'], viewer(manager, failed.source))).toEqual([{ id: '5', outcome: 'done', status: 'failed' }]);
    expect(failed.levels.dismiss).toHaveBeenCalledWith(5);
    expect(failed.levels.request).toHaveBeenCalledWith('import', 'retry', manager.id, 5);

    const waiting = makeSource([page({ status: 'needs-you' })]);
    await waiting.source.act('retry', ['5'], viewer(manager, waiting.source));
    expect(waiting.levels.dismiss).not.toHaveBeenCalled();
    expect(waiting.levels.request).toHaveBeenCalledWith('measure', 'retry', manager.id, null);
  });

  it('cancels a queued run, skips what cannot move, and hides runs from those who may not see them', async () => {
    const { source, levels } = makeSource([page({ status: 'queued' }), page({ id: 9, status: 'running', cancelRequestedAt: AT })]);
    expect(await source.act('cancel', ['5', '9', '77', 'x'], viewer(manager, source))).toEqual([
      { id: '5', outcome: 'done', status: 'cancelled' },
      { id: '9', outcome: 'skipped', status: 'running' },
      { id: '77', outcome: 'not-found', status: null },
      { id: 'x', outcome: 'not-found', status: null },
    ]);
    expect(levels.cancel).toHaveBeenCalledTimes(1);
    expect(await source.act('cancel', ['5'], viewer(reader, source))).toEqual([{ id: '5', outcome: 'not-found', status: null }]);
  });
});
