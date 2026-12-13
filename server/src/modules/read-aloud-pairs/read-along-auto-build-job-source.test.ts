import { Permission } from '@bookorbit/types';

import { ReadAlongAutoBuildJobSource } from './read-along-auto-build-job-source';
import type { AutoBuildPageRow } from './read-along-auto-builds.repository';

function attempt(overrides: Partial<AutoBuildPageRow> = {}): AutoBuildPageRow {
  return {
    id: 3,
    userId: 7,
    audiobookBookId: 20,
    ebookBookId: 10,
    status: 'failed',
    readAlongJobId: null,
    errorCode: 'job-active',
    createdAt: new Date('2026-12-10T10:00:00Z'),
    finishedAt: new Date('2026-12-10T10:00:01Z'),
    dismissedAt: null,
    requesterName: 'Mira',
    key: { prefix: [1], suffix: [], id: 3 },
    ...overrides,
  };
}

function makeSource(rows: AutoBuildPageRow[]) {
  const attempts = {
    pageForJobs: vi.fn(() => Promise.resolve(rows)),
    countForJobs: vi.fn(() => Promise.resolve({ running: 1, failed: 2 })),
    findByIds: vi.fn(() => Promise.resolve(rows)),
  };
  const builds = { dismiss: vi.fn((id: number) => Promise.resolve(attempt({ id, dismissedAt: new Date() }))) };
  const subjects = {
    describe: vi.fn((ids: readonly number[]) =>
      Promise.resolve(
        new Map(ids.filter((id) => id !== 99).map((id) => [id, { label: `Book ${id}`, byline: null, url: `/book/${id}`, image: null }])),
      ),
    ),
  };
  const registry = { register: vi.fn() };
  const source = new ReadAlongAutoBuildJobSource(registry as never, attempts as never, builds as never, subjects as never);
  return { source, attempts, builds, subjects, registry };
}

const user = (permissions: Permission[], id = 7) => ({ id, active: true, isSuperuser: false, permissions }) as never;
const owner = { user: user([Permission.LibraryGenerateReadAloud]), access: { own: true, all: false } };
const other = { user: user([Permission.LibraryGenerateReadAloud], 8), access: { own: true, all: false } };
const admin = { user: user([Permission.ManageAppSettings], 9), access: { own: false, all: true } };
const QUERY = { view: 'failed' as const, owner: { id: 7, ownerless: false }, cutoffAt: new Date(0), after: null, typeIndex: 15, limit: 51 };
const listed = (row: AutoBuildPageRow) => ({ nativeId: String(row.id), key: row.key, attempt: row, item: {} as never });

describe('ReadAlongAutoBuildJobSource', () => {
  it('registers itself; makers of read-alongs see their own tries, server managers everyone', () => {
    const { source, registry } = makeSource([]);
    source.onModuleInit();
    expect(registry.register).toHaveBeenCalledWith(source);
    expect(source.access(user([Permission.LibraryGenerateReadAloud]))).toEqual({ own: true, all: false });
    expect(source.access(user([Permission.ManageAppSettings]))).toEqual({ own: false, all: true });
  });

  it('lists a refused try with its code, a queued one as completed and one under way as running', async () => {
    const { source, attempts } = makeSource([
      attempt(),
      attempt({ id: 4, status: 'completed', errorCode: null, readAlongJobId: 'job-1' }),
      attempt({ id: 5, status: 'running', errorCode: null, finishedAt: null }),
    ]);
    const items = (await source.list(QUERY)).map((row) => row.item);
    expect(attempts.pageForJobs).toHaveBeenCalledWith(expect.objectContaining({ view: 'failed', owner: { id: 7 } }));
    expect(items[0]).toMatchObject({
      status: 'failed',
      reason: 'job-active',
      requester: { id: 7, name: 'Mira' },
      finishedAt: '2026-12-10T10:00:01.000Z',
    });
    expect(items[1]).toMatchObject({ status: 'completed', reason: null });
    expect(items[2]).toMatchObject({ status: 'running', finishedAt: null });
  });

  it('counts the tries under way and the refused ones', async () => {
    const { source } = makeSource([]);
    expect(await source.counts({ owner: null, cutoffAt: new Date(0) })).toEqual({
      queue: 1,
      needsYou: 0,
      failed: 2,
      running: 1,
      queued: 0,
      paused: 0,
    });
  });

  it('names the audiobook the viewer may still open', async () => {
    const { source, subjects } = makeSource([]);
    const described = await source.describe(
      [listed(attempt()), listed(attempt({ id: 4, audiobookBookId: 99 })), listed(attempt({ id: 5, audiobookBookId: null }))],
      owner,
    );
    expect(subjects.describe).toHaveBeenCalledWith([20, 99], { user: owner.user, manages: false });
    expect(described.get('3')).toMatchObject({ label: 'Book 20' });
    expect(described.has('4')).toBe(false);
    expect(described.has('5')).toBe(false);
  });

  it('offers dismiss on a refused try to its owner or a server manager', () => {
    const { source } = makeSource([]);
    expect(source.actions(listed(attempt()), owner).actions).toEqual(['dismiss']);
    expect(source.actions(listed(attempt()), admin).actions).toEqual(['dismiss']);
    expect(source.actions(listed(attempt()), other).actions).toEqual([]);
    expect(source.actions(listed(attempt({ dismissedAt: new Date() })), owner).actions).toEqual([]);
    expect(source.actions(listed(attempt({ status: 'completed' })), owner).actions).toEqual([]);
  });

  it('dismisses through the service and hides another account try', async () => {
    const { source, builds } = makeSource([attempt()]);
    expect(await source.act('dismiss', ['3', 'x'], other)).toEqual([
      { id: '3', outcome: 'not-found', status: null },
      { id: 'x', outcome: 'not-found', status: null },
    ]);
    expect(await source.act('retry', ['3'], owner)).toEqual([{ id: '3', outcome: 'skipped', status: 'failed' }]);
    expect(await source.act('dismiss', ['3'], owner)).toEqual([{ id: '3', outcome: 'done', status: 'failed' }]);
    expect(builds.dismiss).toHaveBeenCalledWith(3);
    builds.dismiss.mockRejectedValueOnce(new Error('db down'));
    expect(await source.act('dismiss', ['3'], admin)).toEqual([{ id: '3', outcome: 'error', status: 'failed' }]);
  });
});
