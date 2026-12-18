/**
 * Maintenance runs against a real Postgres: one waiting attempt per task, a claim two servers race
 * for, writes bound to the worker that owns the run, the sweep, cancel, dismiss and the Jobs reads.
 * The unit tests fake this store; these run its SQL.
 */
import { randomUUID } from 'crypto';

import { eq, like } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { MaintenanceRunsRepository } from '../src/modules/maintenance-runs/maintenance-runs.repository';

type Db = NodePgDatabase<typeof schema>;

describe('Maintenance runs repository (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let repo: MaintenanceRunsRepository;
  const run = randomUUID().slice(0, 8);
  const task = (name: string) => `e2e-${run}-${name}`;
  const past = () => new Date(Date.now() - 1000);

  async function row(id: number) {
    const [found] = await db.select().from(schema.maintenanceRuns).where(eq(schema.maintenanceRuns.id, id));
    return found!;
  }

  async function queued(name: string, overrides: { notBefore?: Date; checkpoint?: Record<string, unknown> | null } = {}) {
    const created = await repo.queue({
      taskKey: task(name),
      signature: 'v1',
      notBefore: overrides.notBefore ?? past(),
      attempt: 1,
      checkpoint: overrides.checkpoint ?? null,
    });
    return created!;
  }

  beforeAll(() => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 6 }));
    db = drizzle(pool, { schema });
    repo = new MaintenanceRunsRepository(db as never);
  });

  afterAll(async () => {
    await db.delete(schema.maintenanceRuns).where(like(schema.maintenanceRuns.taskKey, `e2e-${run}-%`));
    await pool.end();
  });

  afterEach(async () => {
    // Each case claims from a queue every case shares: leave nothing waiting for the next one.
    await db.delete(schema.maintenanceRuns).where(like(schema.maintenanceRuns.taskKey, `e2e-${run}-%`));
  });

  it('keeps one waiting or running attempt per task and signature, and one completed', async () => {
    const first = await queued('one');
    await expect(repo.queue({ taskKey: task('one'), signature: 'v1', notBefore: past(), attempt: 2, checkpoint: null })).resolves.toBeNull();
    await expect(repo.queue({ taskKey: task('one'), signature: 'v2', notBefore: past(), attempt: 1, checkpoint: null })).resolves.not.toBeNull();
    await expect(repo.taskState(task('one'), 'v1')).resolves.toEqual({ completed: false, active: true, failures: 0 });

    await expect(repo.adopt(task('one'), 'v1')).resolves.toMatchObject({ status: 'completed', errorCode: 'adopted' });
    await expect(repo.adopt(task('one'), 'v1')).resolves.toBeNull();
    await expect(repo.taskState(task('one'), 'v1')).resolves.toMatchObject({ completed: true });
    expect(first.status).toBe('queued');
  });

  it('claims only due attempts, and two workers racing for one get it once', async () => {
    await queued('later', { notBefore: new Date(Date.now() + 60_000) });
    await expect(repo.claimNext('w-a', new Date())).resolves.toBeNull();

    const due = await queued('due');
    const [a, b] = await Promise.all([repo.claimNext('w-a', new Date()), repo.claimNext('w-b', new Date())]);
    const claimed = [a, b].filter((x) => x !== null);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]).toMatchObject({ id: due.id, status: 'running' });
    expect((await row(due.id)).workerId).toBe(claimed[0]!.workerId);
  });

  it('binds progress and the ending to the worker that owns the run', async () => {
    const created = await queued('owned');
    const claimed = (await repo.claimNext('w-a', new Date()))!;
    expect(claimed.id).toBe(created.id);

    await expect(repo.report(claimed.id, 'w-b', { done: 9 })).resolves.toBe(false);
    await expect(repo.report(claimed.id, 'w-a', { done: 3, total: 10, extra: { missing: 1 }, checkpoint: { afterId: 3 } })).resolves.toBe(true);
    expect(await row(claimed.id)).toMatchObject({ done: 3, total: 10, extra: { missing: 1 }, checkpoint: { afterId: 3 } });

    await expect(repo.finish(claimed.id, 'w-b', 'completed', null)).resolves.toBeNull();
    await expect(repo.finish(claimed.id, 'w-a', 'completed', null, { done: 10, failed: 0 })).resolves.toMatchObject({
      status: 'completed',
      done: 10,
    });
    await expect(repo.report(claimed.id, 'w-a', { done: 11 })).resolves.toBe(false);
  });

  it('cancels a running attempt so its worker can no longer write to it', async () => {
    await queued('cancel');
    const claimed = (await repo.claimNext('w-a', new Date()))!;
    await expect(repo.cancel(claimed.id)).resolves.toMatchObject({ status: 'cancelled' });
    await expect(repo.cancel(claimed.id)).resolves.toBeNull();
    await expect(repo.report(claimed.id, 'w-a', { done: 1 })).resolves.toBe(false);
    await expect(repo.finish(claimed.id, 'w-a', 'completed', null)).resolves.toBeNull();
    expect((await row(claimed.id)).status).toBe('cancelled');
  });

  it('sweeps a running attempt whose heartbeat went silent, and spares a live one', async () => {
    await queued('stale');
    const stale = (await repo.claimNext('w-a', new Date()))!;
    await db
      .update(schema.maintenanceRuns)
      .set({ heartbeatAt: new Date(Date.now() - 10 * 60_000) })
      .where(eq(schema.maintenanceRuns.id, stale.id));
    await queued('live');
    const live = (await repo.claimNext('w-b', new Date()))!;

    const swept = await repo.failStale(new Date(Date.now() - 90_000));
    expect(swept.map((r) => r.id)).toEqual([stale.id]);
    expect(await row(stale.id)).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
    expect((await row(live.id)).status).toBe('running');
    await expect(repo.report(stale.id, 'w-a', { done: 1 })).resolves.toBe(false);
  });

  it('finds the last stopped attempt to continue from, and dismisses only failed ones', async () => {
    await queued('stop', { checkpoint: null });
    const first = (await repo.claimNext('w-a', new Date()))!;
    await repo.finish(first.id, 'w-a', 'failed', 'items-failed', { done: 4, failed: 1, checkpoint: { afterId: 40 } });
    await repo.queue({ taskKey: task('stop'), signature: 'v1', notBefore: past(), attempt: 2, checkpoint: { afterId: 40 } });
    const second = (await repo.claimNext('w-a', new Date()))!;
    await repo.finish(second.id, 'w-a', 'cancelled', 'shutdown', { done: 6, checkpoint: { afterId: 60 } });

    await expect(repo.lastStopped(task('stop'), 'v1')).resolves.toMatchObject({ id: second.id, checkpoint: { afterId: 60 } });
    await expect(repo.taskState(task('stop'), 'v1')).resolves.toEqual({ completed: false, active: false, failures: 1 });
    await expect(repo.dismiss(second.id)).resolves.toBeNull();
    await expect(repo.dismiss(first.id)).resolves.toMatchObject({ id: first.id });
    await expect(repo.dismiss(first.id)).resolves.toBeNull();
  });

  it('reads the Jobs views: running before waiting, Failed until dismissed, History after', async () => {
    const waiting = await queued('page-wait', { notBefore: new Date(Date.now() + 60_000) });
    await queued('page-run');
    const running = (await repo.claimNext('w-a', new Date()))!;
    await queued('page-fail');
    const failing = (await repo.claimNext('w-a', new Date()))!;
    await repo.finish(failing.id, 'w-a', 'failed', 'crashed');
    const cutoffAt = new Date(Date.now() - 60_000);
    const base = { cutoffAt, after: null, typeIndex: 14, limit: 50 };

    const queue = await repo.pageForJobs({ view: 'queue', ...base });
    expect(queue.map((r) => r.id)).toEqual([running.id, waiting.id]);
    expect((await repo.pageForJobs({ view: 'failed', ...base })).map((r) => r.id)).toEqual([failing.id]);
    await expect(repo.countForJobs(cutoffAt)).resolves.toEqual({ running: 1, queued: 1, failed: 1 });

    const next = await repo.pageForJobs({ view: 'queue', ...base, after: { ...queue[0]!.key, typeIndex: 14 } });
    expect(next.map((r) => r.id)).toEqual([waiting.id]);

    await repo.dismiss(failing.id);
    expect(await repo.pageForJobs({ view: 'failed', ...base })).toEqual([]);
    expect((await repo.pageForJobs({ view: 'history', ...base })).map((r) => r.id)).toEqual([failing.id]);
  });
});
