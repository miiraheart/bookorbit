/**
 * Discover refresh runs against a real Postgres: a run started, reported and ended once, the sweep of silent runs
 * that spares a live pass, and the Jobs paging of the queue, Failed and History views. The unit tests mock the
 * repository; these run its SQL.
 */
import { randomUUID } from 'crypto';

import { eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { DiscoverRefreshRunsRepository } from '../src/modules/discover/discover-refresh-runs.repository';

type Db = NodePgDatabase<typeof schema>;

describe('Discover refresh run queries (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let repo: DiscoverRefreshRunsRepository;
  const tag = randomUUID().slice(0, 8);
  const userIds: number[] = [];
  const runIds: number[] = [];
  const counts = {
    requests: 10,
    feedsOk: 8,
    feedsFailed: 2,
    feedsPlanned: 40,
    currentSource: 'apple-fr' as const,
    doneSources: ['goodreads-charts' as const],
  };

  async function admin(name: string) {
    const [row] = await db
      .insert(schema.users)
      .values({ username: `dr-${tag}-${name}`, name, passwordHash: 'x', active: true, isSuperuser: false })
      .returning({ id: schema.users.id });
    userIds.push(row!.id);
    return row!.id;
  }

  async function started(kind: 'nightly' | 'full' | 'slow', by: number | null) {
    const run = await repo.start(kind, by);
    runIds.push(run.id);
    return run;
  }

  beforeAll(() => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    repo = new DiscoverRefreshRunsRepository(db as never);
  });

  afterAll(async () => {
    if (runIds.length) await db.delete(schema.discoverRefreshRuns).where(inArray(schema.discoverRefreshRuns.id, runIds));
    if (userIds.length) await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    await pool.end();
  });

  it('starts a run, reports it and ends it once, keeping a failure code', async () => {
    const run = await started('nightly', null);
    expect(run).toMatchObject({ status: 'running', kind: 'nightly', requestedBy: null });
    await repo.progress(run.id, counts);
    expect((await repo.findByIds([run.id]))[0]).toMatchObject(counts);

    expect(await repo.finish(run.id, 'failed', counts, { code: 'challenge', error: 'bot challenge on /charts' })).toMatchObject({
      status: 'failed',
      errorCode: 'challenge',
    });
    expect(await repo.finish(run.id, 'completed', counts)).toBeNull();
    await repo.progress(run.id, { ...counts, requests: 99, feedsOk: 99, feedsFailed: 0 });
    expect((await repo.findByIds([run.id]))[0]).toMatchObject({ status: 'failed', requests: 10 });
  });

  it('keeps the plan, the source being read and the sources done, and reads the newest pass back', async () => {
    const run = await started('full', null);
    await repo.progress(run.id, { ...counts, currentSource: 'goodreads-lists', doneSources: ['goodreads-charts', 'apple-fr'] });
    expect(await repo.latest()).toMatchObject({
      id: run.id,
      feedsPlanned: 40,
      currentSource: 'goodreads-lists',
      doneSources: ['goodreads-charts', 'apple-fr'],
    });
    await repo.finish(run.id, 'completed', { ...counts, currentSource: null, doneSources: ['goodreads-charts', 'apple-fr', 'goodreads-lists'] });
    expect(await repo.latest()).toMatchObject({
      id: run.id,
      status: 'completed',
      currentSource: null,
      doneSources: ['goodreads-charts', 'apple-fr', 'goodreads-lists'],
    });
  });

  it('fails a running run that stopped reporting and spares the live pass', async () => {
    const dead = await started('nightly', null);
    const live = await started('slow', null);
    const old = new Date(Date.now() - 60 * 60_000);
    await db
      .update(schema.discoverRefreshRuns)
      .set({ heartbeatAt: old })
      .where(inArray(schema.discoverRefreshRuns.id, [dead.id, live.id]));

    const failed = await repo.failStale(new Date(Date.now() - 15 * 60_000), [live.id]);

    expect(failed.map((run) => run.id)).toContain(dead.id);
    expect(failed.map((run) => run.id)).not.toContain(live.id);
    expect((await repo.findByIds([dead.id]))[0]).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
    await repo.finish(live.id, 'completed', counts);
  });

  it('pages the running pass in the queue and the ended ones in Failed and History, with an admin’s run and the scheduled ones', async () => {
    const by = await admin('pages');
    const running = await started('full', by);
    const failed = await started('nightly', null);
    await repo.finish(failed.id, 'failed', counts, { code: 'crashed', error: 'database gone' });
    const done = await started('slow', null);
    await repo.finish(done.id, 'completed', counts);
    const query = { owner: null, cutoffAt: new Date(Date.now() - 86_400_000), after: null, typeIndex: 13, limit: 100 };

    const queue = await repo.pageForJobs({ ...query, view: 'queue' });
    expect(queue.find((row) => row.id === running.id)).toMatchObject({ requesterName: 'pages', key: { prefix: [0, 0], id: running.id } });
    const ownerless = await repo.pageForJobs({ ...query, owner: { id: by, ownerless: false }, view: 'queue' });
    expect(ownerless.map((row) => row.id)).toEqual([running.id]);

    expect((await repo.pageForJobs({ ...query, view: 'failed' })).map((row) => row.id)).toContain(failed.id);
    const withScheduled = await repo.pageForJobs({ ...query, owner: { id: by, ownerless: true }, view: 'failed' });
    expect(withScheduled.map((row) => row.id)).toContain(failed.id);
    const onlyTheirs = await repo.pageForJobs({ ...query, owner: { id: by, ownerless: false }, view: 'failed' });
    expect(onlyTheirs.map((row) => row.id)).not.toContain(failed.id);
    expect(await repo.countForJobs({ id: by, ownerless: false }, query.cutoffAt)).toEqual({ running: 1, failed: 0 });
    const scheduledBefore = await repo.countForJobs({ id: by, ownerless: true }, query.cutoffAt);
    expect(scheduledBefore.failed).toBeGreaterThanOrEqual(1);
    await repo.dismiss(failed.id);
    expect((await repo.countForJobs({ id: by, ownerless: true }, query.cutoffAt)).failed).toBe(scheduledBefore.failed - 1);
    expect((await repo.pageForJobs({ ...query, view: 'failed' })).map((row) => row.id)).not.toContain(failed.id);
    const history = (await repo.pageForJobs({ ...query, view: 'history' })).map((row) => row.id);
    expect(history).toEqual(expect.arrayContaining([failed.id, done.id]));

    const [first] = await repo.pageForJobs({ ...query, view: 'history', limit: 1 });
    const next = await repo.pageForJobs({ ...query, view: 'history', after: { ...first!.key, typeIndex: 13 } });
    expect(first!.id).toBe(history[0]);
    expect(next.map((row) => row.id)).toEqual(history.slice(1));

    await repo.finish(running.id, 'completed', counts);
    expect(await repo.countForJobs({ id: by, ownerless: false }, query.cutoffAt)).toEqual({ running: 0, failed: 0 });
    await db.update(schema.discoverRefreshRuns).set({ requestedBy: null }).where(eq(schema.discoverRefreshRuns.id, running.id));
  });

  it('keeps a run started by an admin since deleted out of other admins’ Mine, and keeps the scheduled ones in it', async () => {
    const gone = await admin('gone');
    const other = await admin('other');
    const manual = await started('full', gone);
    const scheduled = await started('nightly', null);
    await repo.finish(manual.id, 'failed', counts, { code: 'crashed', error: 'x' });
    await repo.finish(scheduled.id, 'failed', counts, { code: 'crashed', error: 'x' });
    await db.delete(schema.users).where(eq(schema.users.id, gone));
    expect((await repo.findByIds([manual.id]))[0]).toMatchObject({ requestedBy: null, scheduled: false });

    const query = { cutoffAt: new Date(Date.now() - 86_400_000), after: null, typeIndex: 13, limit: 100 };
    const mine = (await repo.pageForJobs({ ...query, owner: { id: other, ownerless: true }, view: 'failed' })).map((row) => row.id);
    expect(mine).toContain(scheduled.id);
    expect(mine).not.toContain(manual.id);
    const all = (await repo.pageForJobs({ ...query, owner: null, view: 'failed' })).map((row) => row.id);
    expect(all).toEqual(expect.arrayContaining([manual.id, scheduled.id]));
  });
});
