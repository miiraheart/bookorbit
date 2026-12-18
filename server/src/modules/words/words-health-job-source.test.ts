import { Logger } from '@nestjs/common';
import { Permission } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import type { JobViewer } from '../jobs/job-source';
import { WordsHealthJobSource } from './words-health-job-source';
import type { WordsHealthPageRow } from './words-health.repository';

function user(id: number, permissions: Permission[] = [], isSuperuser = false): RequestUser {
  return { id, active: true, isSuperuser, permissions } as unknown as RequestUser;
}

const manager = user(2, [Permission.ManageAppSettings]);
const reader = user(7, [Permission.BookRequestAccess]);
const AT = new Date('2026-12-18T09:15:00.000Z');
const LATER = new Date('2026-12-18T09:15:02.000Z');
const QUERY = { owner: null, cutoffAt: new Date(0), after: null, typeIndex: 20, limit: 51 };

function check(change: Partial<WordsHealthPageRow> = {}): WordsHealthPageRow {
  return {
    id: 5,
    trigger: 'schedule',
    status: 'running',
    errorCode: null,
    createdAt: AT,
    finishedAt: null,
    dismissedAt: null,
    key: { prefix: [0, 0], suffix: [1], id: 5 },
    ...change,
  };
}

function makeSource(rows: WordsHealthPageRow[] = []) {
  const registry = new JobSourceRegistry();
  const repo = {
    pageForJobs: vi.fn(() => Promise.resolve(rows)),
    countForJobs: vi.fn(() => Promise.resolve({ running: 1, failed: 2 })),
    findByIds: vi.fn(() => Promise.resolve(rows)),
  };
  const health = {
    retry: vi.fn((id: number) => Promise.resolve(check({ id, status: 'failed', dismissedAt: LATER }))),
    dismiss: vi.fn((id: number) => Promise.resolve(check({ id, status: 'failed', dismissedAt: LATER }))),
  };
  const source = new WordsHealthJobSource(registry, repo as never, health as never);
  return { source, registry, repo, health };
}

const viewer = (who: RequestUser, source: WordsHealthJobSource): JobViewer => ({ user: who, access: source.access(who) });

afterEach(() => vi.restoreAllMocks());

describe('WordsHealthJobSource', () => {
  it('registers itself, and only those who manage the server see the checks, as ownerless work', () => {
    const { source, registry } = makeSource();
    source.onModuleInit();
    expect(registry.get('words-health')).toBe(source);
    expect(source.access(manager)).toEqual({ own: false, all: true });
    expect(source.access(user(1, [], true))).toEqual({ own: false, all: true });
    expect(source.access(reader)).toEqual({ own: false, all: false });
  });

  it('lists a running check, a failed one with its code and a completed one, each in its view', async () => {
    const running = makeSource([check()]);
    const [live] = await running.source.list({ ...QUERY, view: 'queue' });
    expect(running.repo.pageForJobs).toHaveBeenCalledWith(expect.objectContaining({ view: 'queue', typeIndex: 20, limit: 51 }));
    expect(live!.item).toMatchObject({ kind: 'schedule', status: 'running', reason: null, startedAt: AT.toISOString(), finishedAt: null });

    const ended = makeSource([
      check({ status: 'failed', errorCode: 'unavailable', finishedAt: LATER }),
      check({ id: 6, status: 'completed', finishedAt: LATER }),
    ]);
    const [failed, completed] = await ended.source.list({ ...QUERY, view: 'history' });
    expect(failed!.item).toMatchObject({ status: 'failed', reason: 'unavailable', finishedAt: LATER.toISOString() });
    expect(completed!.item).toMatchObject({ status: 'completed', reason: null });
  });

  it('counts the running check and the failed ones, and never needs a person', async () => {
    const { source } = makeSource();
    expect(await source.counts({ owner: null, cutoffAt: new Date(0) })).toEqual({
      queue: 1,
      needsYou: 0,
      failed: 2,
      running: 1,
      queued: 0,
      paused: 0,
    });
  });

  it('offers retry and dismiss on a failed check only, to a manager only', () => {
    const { source } = makeSource();
    const failed = { nativeId: '5', key: check().key, check: check({ status: 'failed' }), item: {} as never };
    expect(source.actions(failed, viewer(manager, source)).actions).toEqual(['retry', 'dismiss']);
    expect(source.actions({ ...failed, check: check() }, viewer(manager, source)).actions).toEqual([]);
    expect(source.actions({ ...failed, check: check({ status: 'failed', dismissedAt: LATER }) }, viewer(manager, source)).actions).toEqual([]);
    expect(source.actions(failed, viewer(reader, source)).actions).toEqual([]);
  });

  it('retries or dismisses a failed check, skips what cannot be, and hides checks from a viewer who may not see them', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const failed = makeSource([check({ status: 'failed', errorCode: 'error', finishedAt: LATER })]);
    expect(await failed.source.act('retry', ['5'], viewer(manager, failed.source))).toEqual([{ id: '5', outcome: 'done', status: 'failed' }]);
    expect(failed.health.retry).toHaveBeenCalledWith(5);
    expect(await failed.source.act('dismiss', ['5'], viewer(manager, failed.source))).toEqual([{ id: '5', outcome: 'done', status: 'failed' }]);
    expect(failed.health.dismiss).toHaveBeenCalledWith(5);
    failed.health.retry.mockResolvedValueOnce(null as never);
    expect(await failed.source.act('retry', ['5'], viewer(manager, failed.source))).toEqual([{ id: '5', outcome: 'skipped', status: 'failed' }]);
    failed.health.retry.mockRejectedValueOnce(new Error('db down'));
    expect(await failed.source.act('retry', ['5'], viewer(manager, failed.source))).toEqual([{ id: '5', outcome: 'error', status: 'failed' }]);
    expect(await failed.source.act('retry', ['5'], viewer(reader, failed.source))).toEqual([{ id: '5', outcome: 'not-found', status: null }]);
    expect(await failed.source.act('retry', ['nope'], viewer(manager, failed.source))).toEqual([{ id: 'nope', outcome: 'not-found', status: null }]);

    const running = makeSource([check()]);
    expect(await running.source.act('retry', ['5'], viewer(manager, running.source))).toEqual([{ id: '5', outcome: 'skipped', status: 'running' }]);
  });
});
