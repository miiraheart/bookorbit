import { Permission } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { WorkHoldJobSource, type WorkHoldJobRow } from './work-hold-job-source';
import type { WorkHoldPageRow } from './work-hold.repository';

function user(id: number, permissions: Permission[] = [], isSuperuser = false): RequestUser {
  return { id, active: true, isSuperuser, permissions } as unknown as RequestUser;
}

const manager = user(2, [Permission.ManageAppSettings]);
const admin = user(1, [], true);
const reader = user(8, [Permission.LibraryGenerateReadAloud]);
const HOLD = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000b2';
const AT = new Date('2026-12-18T10:00:00.000Z');
const UNTIL = new Date('2026-12-18T10:30:00.000Z');
const ENDED = new Date('2026-12-18T10:12:00.000Z');

function page(change: Partial<WorkHoldPageRow> = {}): WorkHoldPageRow {
  return {
    id: HOLD,
    status: 'active',
    createdAt: AT,
    expiresAt: UNTIL,
    endedAt: null,
    key: { prefix: [2, 0], suffix: [1], id: HOLD },
    ...change,
  };
}

function makeSource() {
  const registry = new JobSourceRegistry();
  const holds = {
    pageForJobs: vi.fn((): Promise<WorkHoldPageRow[]> => Promise.resolve([])),
    countForJobs: vi.fn(() => Promise.resolve({ active: 1, failed: 2 })),
    findStatuses: vi.fn((): Promise<Array<{ id: string; status: string }>> => Promise.resolve([{ id: HOLD, status: 'active' }])),
  };
  const service = { lift: vi.fn(() => Promise.resolve(true)) };
  const source = new WorkHoldJobSource(registry, holds as never, service as never);
  source.onModuleInit();
  return { source, registry, holds, service };
}

const viewerOf = (who: RequestUser, all = true) => ({ user: who, access: { own: false, all } });
const QUERY = { view: 'queue' as const, owner: null, cutoffAt: AT, after: null, typeIndex: 12, limit: 50 };

async function listed(change: Partial<WorkHoldPageRow>) {
  const { source, holds } = makeSource();
  holds.pageForJobs.mockResolvedValue([page(change)]);
  const [row] = await source.list(QUERY, viewerOf(manager));
  return row!;
}

function rowOf(change: Partial<WorkHoldPageRow> = {}): WorkHoldJobRow {
  const hold = page(change);
  return { nativeId: hold.id, key: hold.key, hold, item: {} as never };
}

describe('WorkHoldJobSource', () => {
  it('registers itself as the work-hold type', () => {
    const { source, registry } = makeSource();
    expect(registry.get('work-hold')).toBe(source);
  });

  it('belongs to no account and shows only to those who manage the server', () => {
    const { source } = makeSource();
    expect(source.access(manager)).toEqual({ own: false, all: true });
    expect(source.access(admin)).toEqual({ own: false, all: true });
    expect(source.access(reader)).toEqual({ own: false, all: false });
    expect(source.access({ ...manager, active: false } as RequestUser)).toEqual({ own: false, all: false });
  });

  it('shows an active hold as paused, from when it was taken', async () => {
    const row = await listed({});
    expect(row.nativeId).toBe(HOLD);
    expect(row.item).toMatchObject({
      shape: 'job',
      status: 'paused',
      reason: 'held',
      requester: null,
      createdAt: AT.toISOString(),
      pausedAt: AT.toISOString(),
      finishedAt: null,
    });
  });

  it.each([
    ['released', 'completed', null],
    ['expired', 'failed', 'expired'],
    ['cancelled', 'cancelled', 'lifted'],
  ])('shows a %s hold as %s', async (status, shown, reason) => {
    const row = await listed({ status, endedAt: ENDED, key: { prefix: [1], suffix: [], id: HOLD } });
    expect(row.item).toMatchObject({ status: shown, reason, pausedAt: null, finishedAt: ENDED.toISOString() });
  });

  it.each(['queue', 'needs-you', 'failed', 'history'] as const)('reads the %s view with the cursor it was given', async (view) => {
    const { source, holds } = makeSource();
    const after = { prefix: [5], suffix: [], id: OTHER, typeIndex: 12 };
    await source.list({ ...QUERY, view, after }, viewerOf(manager));
    expect(holds.pageForJobs).toHaveBeenCalledWith({ view, cutoffAt: AT, after, typeIndex: 12, limit: 50 });
  });

  it('lists nothing for a viewer who may not see it, or for a read of one account without the ownerless rows', async () => {
    const { source, holds } = makeSource();
    await expect(source.list(QUERY, viewerOf(reader, false))).resolves.toEqual([]);
    await expect(source.list({ ...QUERY, owner: { id: 2, ownerless: false } }, viewerOf(manager))).resolves.toEqual([]);
    expect(holds.pageForJobs).not.toHaveBeenCalled();

    await source.list({ ...QUERY, owner: { id: 2, ownerless: true } }, viewerOf(manager));
    expect(holds.pageForJobs).toHaveBeenCalledTimes(1);
  });

  it('counts active holds as paused and expired ones as failed', async () => {
    const { source, holds } = makeSource();
    await expect(source.counts({ owner: null, cutoffAt: AT }, viewerOf(manager))).resolves.toEqual({
      queue: 1,
      needsYou: 0,
      failed: 2,
      running: 0,
      queued: 0,
      paused: 1,
    });
    expect(holds.countForJobs).toHaveBeenCalledWith(AT);
    await expect(source.counts({ owner: null, cutoffAt: AT }, viewerOf(reader, false))).resolves.toMatchObject({ queue: 0, paused: 0, failed: 0 });
    await expect(source.counts({ owner: { id: 2, ownerless: false }, cutoffAt: AT }, viewerOf(manager))).resolves.toMatchObject({ queue: 0 });
    expect(holds.countForJobs).toHaveBeenCalledTimes(1);
  });

  it('names no subject, so the row reads with its own title', async () => {
    const { source } = makeSource();
    await expect(source.describe([rowOf()])).resolves.toEqual(new Map());
  });

  it('offers resume on an active hold only', () => {
    const { source } = makeSource();
    expect(source.actions(rowOf(), viewerOf(manager))).toEqual({ actions: ['resume'], note: null });
    expect(source.actions(rowOf({ status: 'released', endedAt: ENDED }), viewerOf(manager))).toEqual({ actions: [], note: null });
  });

  it('lifts an active hold on resume and records who lifted it', async () => {
    const { source, service } = makeSource();
    await expect(source.act('resume', [HOLD], viewerOf(manager))).resolves.toEqual([{ id: HOLD, outcome: 'done', status: 'cancelled' }]);
    expect(service.lift).toHaveBeenCalledWith(HOLD, manager.id);
  });

  it('skips a hold that already ended, or ended while being lifted', async () => {
    const { source, holds, service } = makeSource();
    holds.findStatuses.mockResolvedValue([{ id: HOLD, status: 'released' }]);
    await expect(source.act('resume', [HOLD], viewerOf(manager))).resolves.toEqual([{ id: HOLD, outcome: 'skipped', status: 'completed' }]);
    expect(service.lift).not.toHaveBeenCalled();

    holds.findStatuses.mockResolvedValue([{ id: HOLD, status: 'active' }]);
    service.lift.mockResolvedValue(false);
    await expect(source.act('resume', [HOLD], viewerOf(manager))).resolves.toEqual([{ id: HOLD, outcome: 'skipped', status: null }]);
  });

  it('refuses any other action', async () => {
    const { source, service } = makeSource();
    await expect(source.act('cancel', [HOLD], viewerOf(manager))).resolves.toEqual([{ id: HOLD, outcome: 'refused', status: 'paused' }]);
    expect(service.lift).not.toHaveBeenCalled();
  });

  it('answers not found for an unknown or malformed id', async () => {
    const { source, holds } = makeSource();
    holds.findStatuses.mockResolvedValue([]);
    await expect(source.act('resume', [OTHER, 'not-a-uuid'], viewerOf(manager))).resolves.toEqual([
      { id: OTHER, outcome: 'not-found', status: null },
      { id: 'not-a-uuid', outcome: 'not-found', status: null },
    ]);
    expect(holds.findStatuses).toHaveBeenCalledWith([OTHER]);
  });

  it('lets no one else act on a hold', async () => {
    const { source, holds, service } = makeSource();
    await expect(source.act('resume', [HOLD], viewerOf(reader, false))).resolves.toEqual([{ id: HOLD, outcome: 'not-found', status: null }]);
    expect(holds.findStatuses).not.toHaveBeenCalled();
    expect(service.lift).not.toHaveBeenCalled();
  });
});
