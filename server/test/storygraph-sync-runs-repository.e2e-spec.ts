/**
 * StoryGraph sync runs against a real Postgres: one unfinished run per account, a paused run resumed
 * by the next pass, the sweep of silent runs, the Jobs paging, and the single row that keeps the
 * bot check pause across restarts. The unit tests mock the repository; these run its SQL.
 */
import { randomUUID } from 'crypto';

import { eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { StorygraphSyncRunsRepository } from '../src/modules/storygraph/storygraph-sync-runs.repository';

type Db = NodePgDatabase<typeof schema>;

describe('StoryGraph sync run queries (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let repo: StorygraphSyncRunsRepository;
  const tag = randomUUID().slice(0, 8);
  const userIds: number[] = [];

  async function user(name: string) {
    const [row] = await db
      .insert(schema.users)
      .values({ username: `sg-${tag}-${name}`, name, passwordHash: 'x', active: true, isSuperuser: false })
      .returning({ id: schema.users.id });
    userIds.push(row!.id);
    return row!.id;
  }

  beforeAll(async () => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    repo = new StorygraphSyncRunsRepository(db as never);
    await repo.clearBlock();
  });

  afterAll(async () => {
    if (userIds.length) await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    await repo.clearBlock();
    await pool.end();
  });

  it('joins the running run instead of starting a second one, even when asked twice at once', async () => {
    const id = await user('twice');
    const [a, b] = await Promise.all([repo.start(id, 'manual', 5), repo.start(id, 'auto', 5)]);

    expect(a.run.id).toBe(b.run.id);
    expect([a.joined, b.joined].sort()).toEqual([false, true]);
  });

  it('pauses the running run, resumes the same run on the next pass and ends it once', async () => {
    const id = await user('pause');
    const { run } = await repo.start(id, 'manual', 10);
    await repo.progress(run.id, { synced: 3, skipped: 1, failed: 0 });

    const retryAt = new Date(Date.now() + 30 * 60_000);
    const paused = await repo.pauseRun(run.id, retryAt, { synced: 3, skipped: 1, failed: 0 });
    expect(paused).toMatchObject({ id: run.id, status: 'paused', processedBooks: 4 });
    expect(paused!.retryAt?.getTime()).toBe(retryAt.getTime());
    expect(await repo.pausedRuns()).toContainEqual({ id: run.id, userId: id });

    const resumed = await repo.start(id, 'retry', 6);
    expect(resumed).toMatchObject({ joined: false, run: { id: run.id, status: 'running', totalBooks: 6, retryAt: null } });

    expect(await repo.finish(run.id, 'completed')).toMatchObject({ status: 'completed' });
    expect(await repo.finish(run.id, 'failed', 'crashed')).toBeNull();
  });

  it('opens a paused run for an account with no pass running, and cancels it when the account cannot sync', async () => {
    const id = await user('auto');
    const paused = await repo.pause(id, new Date(Date.now() + 60_000));
    expect(paused).toMatchObject({ status: 'paused', trigger: 'auto' });

    expect(await repo.cancelPaused(paused.id + 1_000_000, 'not-connected')).toBeNull();
    expect(await repo.cancelPaused(paused.id, 'not-connected')).toMatchObject({ id: paused.id, status: 'cancelled', errorCode: 'not-connected' });
  });

  it('never reopens a run that ended while a resume or a pause was on its way', async () => {
    const id = await user('ended');
    const { run } = await repo.start(id, 'manual', 4);
    await repo.pauseRun(run.id, new Date(Date.now() + 60_000), { synced: 0, skipped: 0, failed: 0 });
    expect(await repo.cancelUnfinished({ id: run.id })).toMatchObject({ status: 'cancelled', errorCode: null });

    expect(await repo.start(id, 'retry', 4)).toEqual({ run: null, joined: false });
    expect(await repo.pauseRun(run.id, new Date(), { synced: 1, skipped: 0, failed: 0 })).toBeNull();
    expect((await repo.findByIds([run.id]))[0]).toMatchObject({ status: 'cancelled' });

    const fresh = await repo.pause(id, new Date(Date.now() + 60_000));
    expect(fresh.id).not.toBe(run.id);
    expect(fresh).toMatchObject({ status: 'paused', trigger: 'auto' });
  });

  it('cancels a run left running by a restart, by its id or by its account', async () => {
    const id = await user('orphan');
    const { run } = await repo.start(id, 'manual', 2);

    expect(await repo.cancelUnfinished({ userId: id })).toMatchObject({ id: run.id, status: 'cancelled' });
    expect(await repo.cancelUnfinished({ id: run.id })).toBeNull();
  });

  it('fails a running run that stopped reporting and leaves a live one alone', async () => {
    const silent = await user('silent');
    const live = await user('live');
    const { run: dead } = await repo.start(silent, 'manual', 1);
    const { run: alive } = await repo.start(live, 'manual', 1);
    await db
      .update(schema.storygraphSyncRuns)
      .set({ heartbeatAt: new Date(Date.now() - 60 * 60_000) })
      .where(eq(schema.storygraphSyncRuns.id, dead.id));

    await db
      .update(schema.storygraphSyncRuns)
      .set({ heartbeatAt: new Date(Date.now() - 60 * 60_000) })
      .where(eq(schema.storygraphSyncRuns.id, alive.id));

    const failed = await repo.failStale(new Date(Date.now() - 10 * 60_000), [alive.id]);

    expect(failed.map((row) => row.id)).toContain(dead.id);
    expect(failed.map((row) => row.id)).not.toContain(alive.id);
    expect((await repo.findByIds([dead.id]))[0]).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
  });

  it('pages one account’s runs per view and keeps a dismissed failure out of Failed', async () => {
    const id = await user('pages');
    const other = await user('other');
    const { run: failed } = await repo.start(id, 'manual', 2);
    await repo.finish(failed.id, 'failed', 'crashed');
    await repo.start(id, 'manual', 3);
    await repo.start(other, 'manual', 3);
    const query = { owner: { id }, cutoffAt: new Date(Date.now() - 86_400_000), after: null, typeIndex: 12, limit: 50 };

    const queue = await repo.pageForJobs({ ...query, view: 'queue' });
    expect(queue.map((row) => row.userId)).toEqual([id]);
    expect(queue[0]!.key.prefix).toEqual([0, 0]);
    expect((await repo.pageForJobs({ ...query, view: 'failed' })).map((row) => row.id)).toEqual([failed.id]);
    expect(await repo.countForJobs({ id }, query.cutoffAt)).toEqual({ running: 1, paused: 0, failed: 1 });

    await repo.dismiss(failed.id);
    expect(await repo.pageForJobs({ ...query, view: 'failed' })).toEqual([]);
    expect((await repo.pageForJobs({ ...query, view: 'history' })).map((row) => row.id)).toEqual([failed.id]);
  });

  it('keeps one server-wide bot check row, replaced on each new block and gone after a success', async () => {
    const first = { detectedAt: new Date('2026-12-17T12:00:00.000Z'), retryAt: new Date('2026-12-17T12:30:00.000Z'), step: 1 };
    await repo.saveBlock(first);
    await repo.saveBlock({ ...first, retryAt: new Date('2026-12-17T13:30:00.000Z'), step: 2 });

    expect(await repo.loadBlock()).toEqual({ id: 1, ...first, retryAt: new Date('2026-12-17T13:30:00.000Z'), step: 2 });
    await repo.clearBlock();
    expect(await repo.loadBlock()).toBeNull();
  });
});
