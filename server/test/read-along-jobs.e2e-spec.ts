/**
 * The Jobs page rows of read-along background work against a real Postgres: bulk request batches
 * through every state, "complete" books in each view, the read-along marks refreshes with their one
 * queued row and their keep times, and the tries of the automatic build.
 */
import { randomUUID } from 'crypto';

import { eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { READ_ALONG_STATES_REFRESH_RETENTION, type BulkRequestHalfResult } from '@bookorbit/types';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { BookCompletionJobsRepository } from '../src/modules/book-complete/book-completion-jobs.repository';
import { BookCompletionRepository } from '../src/modules/book-complete/book-completion.repository';
import { BookRequestBulkJobsRepository } from '../src/modules/book-complete/book-request-bulk-jobs.repository';
import { BookRequestBulkRepository } from '../src/modules/book-complete/book-request-bulk.repository';
import { ReadAlongAutoBuildsRepository } from '../src/modules/read-aloud-pairs/read-along-auto-builds.repository';
import { ReadAlongStateRefreshesRepository } from '../src/modules/read-aloud-pairs/read-along-state-refreshes.repository';

type Db = NodePgDatabase<typeof schema>;

const DAY = 24 * 60 * 60 * 1000;
const page = (view: 'queue' | 'needs-you' | 'failed' | 'history', owner: number | null, cutoffAt = new Date(Date.now() - 7 * DAY)) => ({
  view,
  owner: owner === null ? null : { id: owner },
  cutoffAt,
  after: null,
  typeIndex: 0,
  limit: 50,
});
const cancelledHalf: BulkRequestHalfResult = {
  mediaKind: 'ebook',
  outcome: 'skipped',
  reason: 'cancelled',
  requestId: null,
  requestVisible: false,
  bookId: null,
  message: null,
};

describe('Read-along work on the Jobs page (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  const run = randomUUID().slice(0, 8);
  const userIds: number[] = [];

  async function user(name: string) {
    const [row] = await db
      .insert(schema.users)
      .values({ username: `rj-${run}-${name}`, name, passwordHash: 'x' })
      .returning({ id: schema.users.id });
    userIds.push(row!.id);
    return row!.id;
  }

  beforeAll(() => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
  });

  afterAll(async () => {
    if (userIds.length) await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    await pool.end();
  });

  it('walks a bulk batch from queued to running to completed, and lists it in each view for its owner only', async () => {
    const bulk = new BookRequestBulkRepository(db as never);
    const jobs = new BookRequestBulkJobsRepository(db as never);
    const owner = await user('batch');
    const other = await user('batch-other');
    const batchId = await bulk.createBatch(owner, 'ebook', [
      { key: 'a', title: 'A' },
      { key: 'b', title: 'B' },
    ]);
    const ids = (await jobs.pageForJobs(page('queue', owner))).map((row) => row.id);
    expect(ids).toContain(batchId);
    expect(await jobs.pageForJobs(page('queue', other))).toEqual([]);

    const [first, second] = (await bulk.findBatch(batchId))!.items;
    expect(await bulk.markRunning(first!.id, batchId)).toEqual({ claimed: true, batchStarted: true });
    expect(await bulk.markRunning(first!.id, batchId)).toEqual({ claimed: true, batchStarted: false });
    await bulk.finishItem(first!.id, [], null);
    expect(await bulk.settleBatches(batchId)).toEqual([]);
    const running = (await jobs.pageForJobs(page('queue', owner))).find((row) => row.id === batchId)!;
    expect(running).toMatchObject({ status: 'running', total: 2, done: 1, failedBooks: 0 });
    expect(running.startedAt).not.toBeNull();

    await bulk.markRunning(second!.id, batchId);
    await bulk.finishItem(second!.id, [{ ...cancelledHalf, outcome: 'failed', reason: null, message: 'nope' }], null);
    expect(await bulk.settleBatches(batchId)).toEqual([expect.objectContaining({ id: batchId, userId: owner, status: 'completed' })]);
    const ended = (await jobs.pageForJobs(page('history', owner))).find((row) => row.id === batchId)!;
    expect(ended).toMatchObject({ status: 'completed', done: 2, failedBooks: 1 });
    expect(ended.finishedAt).not.toBeNull();
    expect(await jobs.countForJobs({ id: owner }, new Date(0))).toEqual({ running: 0, queued: 0, failed: 0 });
  });

  it('cancels a batch part way: what was not reached closes as cancelled and the batch ends cancelled', async () => {
    const bulk = new BookRequestBulkRepository(db as never);
    const jobs = new BookRequestBulkJobsRepository(db as never);
    const owner = await user('cancel');
    const batchId = await bulk.createBatch(owner, 'ebook', [
      { key: 'a', title: 'A' },
      { key: 'b', title: 'B' },
    ]);
    const [first] = (await bulk.findBatch(batchId))!.items;
    await bulk.markRunning(first!.id, batchId);
    expect(await bulk.stopBatch(batchId, 'cancelled', () => [cancelledHalf])).toBe(true);
    expect(await bulk.stopBatch(batchId, 'cancelled', () => [cancelledHalf])).toBe(false);
    expect(await bulk.settleBatches(batchId)).toEqual([]);
    const second = (await bulk.findBatch(batchId))!.items[1]!;
    expect(await bulk.markRunning(second.id, batchId)).toEqual({ claimed: false, batchStarted: false });
    expect((await bulk.findBatch(batchId))!.items[1]!.status).toBe('done');
    // After a restart the book that was under way is still taken up and finished, so the batch can end.
    expect((await bulk.nextItem())?.item.id).toBe(first!.id);
    await bulk.finishItem(first!.id, [], null);
    await bulk.settleBatches(batchId);
    const [batch] = await bulk.findBatchesByIds([batchId]);
    expect(batch).toMatchObject({ status: 'cancelled', stoppedReason: 'cancelled' });
    expect((await bulk.findBatch(batchId))!.items[1]!.halves[0]!.reason).toBe('cancelled');
    // Books closed by the cancel were never reached: "cancelled after 1 of 2", not "2 of 2".
    expect((await jobs.pageForJobs(page('history', owner))).find((row) => row.id === batchId)).toMatchObject({ done: 1, total: 2 });
  });

  it('ends a batch cancelled before any book was reached as cancelled, with no start time', async () => {
    const bulk = new BookRequestBulkRepository(db as never);
    const owner = await user('cancel-queued');
    const batchId = await bulk.createBatch(owner, 'ebook', [{ key: 'a', title: 'A' }]);
    expect(await bulk.stopBatch(batchId, 'cancelled', () => [cancelledHalf])).toBe(true);
    expect(await bulk.settleBatches(batchId)).toEqual([expect.objectContaining({ id: batchId, status: 'cancelled' })]);
    const [batch] = await bulk.findBatchesByIds([batchId]);
    expect(batch).toMatchObject({ status: 'cancelled', startedAt: null });
  });

  it('ends a batch stopped at the self-serve limit as failed, in Failed then History', async () => {
    const bulk = new BookRequestBulkRepository(db as never);
    const jobs = new BookRequestBulkJobsRepository(db as never);
    const owner = await user('limit');
    const batchId = await bulk.createBatch(owner, 'audiobook', [{ key: 'a', title: 'A' }]);
    await bulk.stopBatch(batchId, 'selfServeLimit', () => [cancelledHalf]);
    await bulk.settleBatches(batchId);
    expect((await jobs.pageForJobs(page('failed', owner))).map((row) => row.id)).toEqual([batchId]);
    expect(await jobs.countForJobs({ id: owner }, new Date(0))).toEqual({ running: 0, queued: 0, failed: 1 });
    const later = new Date(Date.now() + DAY);
    expect(await jobs.pageForJobs(page('failed', owner, later))).toEqual([]);
    expect((await jobs.pageForJobs(page('history', owner, later))).map((row) => row.id)).toEqual([batchId]);
  });

  it('lists "complete" books by view: running, needing a person, failed, history, and hides another account', async () => {
    const completions = new BookCompletionRepository(db as never);
    const jobs = new BookCompletionJobsRepository(db as never);
    const owner = await user('complete');
    const other = await user('complete-other');
    const insert = (state: string, createdAt = new Date()) =>
      completions.create({ userId: owner, title: `C ${state}`, state: state as never, createdAt });
    const waiting = await insert('waiting');
    const review = await insert('review');
    const attention = await insert('attention');
    const oldAttention = await insert('attention', new Date(Date.now() - 40 * DAY));
    // Stuck on the same stop since soon after it was asked for: it turned failed at day 30, not when it last changed.
    const lapsed = await completions.create({
      userId: owner,
      title: 'C lapsed',
      state: 'attention',
      createdAt: new Date(Date.now() - 31 * DAY),
      updatedAt: new Date(Date.now() - 29 * DAY),
    });
    const longLapsed = await completions.create({
      userId: owner,
      title: 'C long lapsed',
      state: 'attention',
      createdAt: new Date(Date.now() - 45 * DAY),
      updatedAt: new Date(Date.now() - 44 * DAY),
    });
    const failed = await insert('failed');
    const ready = await insert('ready');
    const cancelled = await insert('linking');
    expect(await completions.cancel(cancelled)).toMatchObject({ state: 'cancelled' });
    expect(await completions.cancel(cancelled)).toBeNull();
    await completions.update(cancelled, { state: 'building' });
    expect((await completions.findById(cancelled))!.state).toBe('cancelled');

    const ids = async (view: 'queue' | 'needs-you' | 'failed' | 'history') => (await jobs.pageForJobs(page(view, owner))).map((row) => row.id).sort();
    expect(await ids('queue')).toEqual([waiting]);
    expect(await ids('needs-you')).toEqual([review, attention].sort());
    // A stop nobody fixed turned failed at day 30: 40 days old, it left Failed 10 days ago, whatever touched it since.
    expect(await ids('failed')).toEqual([failed, lapsed].sort());
    expect(await ids('history')).toEqual([ready, cancelled, oldAttention, longLapsed].sort());
    expect(await jobs.countForJobs({ id: owner }, new Date(Date.now() - 7 * DAY))).toEqual({ running: 1, needsYou: 2, failed: 2 });
    expect(await jobs.pageForJobs(page('queue', other))).toEqual([]);

    expect(await completions.dismiss(failed)).toMatchObject({ id: failed });
    expect(await completions.dismiss(failed)).toBeNull();
    expect(await completions.dismiss(waiting)).toBeNull();
    expect(await ids('failed')).toEqual([lapsed]);
    expect(await ids('history')).toEqual([ready, cancelled, failed, oldAttention, longLapsed].sort());
    expect((await completions.findOpen()).map((row) => row.id)).not.toContain(cancelled);
  });

  it('keeps one queued refresh, claims it when the next one starts, fails a left-over running one and prunes by keep time', async () => {
    const runs = new ReadAlongStateRefreshesRepository(db as never);
    await db.delete(schema.readAlongStateRefreshes);
    expect(await runs.enqueue('pair-write')).toBe(true);
    expect(await runs.enqueue('schedule')).toBe(false);
    const claimed = await runs.start('boot');
    expect(claimed).toMatchObject({ status: 'running', trigger: 'pair-write' });
    const fresh = await runs.start('schedule');
    expect(fresh).toMatchObject({ status: 'running', trigger: 'schedule' });
    await runs.complete(claimed.id, { pairs: 3, suggestions: 2, built: 1 });
    expect(await runs.failInterrupted(new Date(fresh.startedAt!.getTime()))).toBe(0);
    expect(await runs.failInterrupted(new Date())).toBe(1);
    const [left] = await runs.findByIds([fresh.id]);
    expect(left).toMatchObject({ status: 'failed', errorCode: 'interrupted' });

    expect((await runs.pageForJobs(page('failed', null))).map((row) => row.id)).toEqual([fresh.id]);
    expect(await runs.countForJobs(new Date(0))).toEqual({ running: 0, queued: 0, failed: 1 });
    expect(await runs.dismissFailed(fresh.id)).toMatchObject({ id: fresh.id });
    expect(await runs.pageForJobs(page('failed', null))).toEqual([]);
    expect((await runs.pageForJobs(page('history', null))).map((row) => row.id).sort()).toEqual([claimed.id, fresh.id].sort());

    const now = Date.now();
    await db
      .update(schema.readAlongStateRefreshes)
      .set({ finishedAt: new Date(now - READ_ALONG_STATES_REFRESH_RETENTION.completedMs - 1000) })
      .where(eq(schema.readAlongStateRefreshes.id, claimed.id));
    expect(await runs.prune(new Date(now))).toBe(1);
    expect(await runs.findByIds([claimed.id])).toEqual([]);
    expect(await runs.findByIds([fresh.id])).toHaveLength(1);
  });

  it('records the tries of the automatic build, and lists them for their owner', async () => {
    const attempts = new ReadAlongAutoBuildsRepository(db as never);
    const owner = await user('auto');
    const other = await user('auto-other');
    const queued = await attempts.start(owner, null as never, null as never);
    const refused = await attempts.start(owner, null as never, null as never);
    await attempts.complete(queued.id, 'job-1');
    await attempts.fail(refused.id, 'job-active');
    const left = await attempts.start(owner, null as never, null as never);
    expect((await attempts.failInterrupted(new Date(left.createdAt.getTime()))).filter((id) => id === owner)).toHaveLength(0);
    expect((await attempts.failInterrupted(new Date())).filter((id) => id === owner)).toHaveLength(1);

    const failedIds = (await attempts.pageForJobs(page('failed', owner))).map((row) => row.id).sort();
    expect(failedIds).toEqual([refused.id, left.id].sort());
    expect((await attempts.pageForJobs(page('history', owner))).map((row) => row.id)).toEqual([queued.id]);
    expect(await attempts.pageForJobs(page('failed', other))).toEqual([]);
    expect(await attempts.dismiss(refused.id)).toMatchObject({ id: refused.id });
    expect(await attempts.dismiss(queued.id)).toBeNull();
    expect(await attempts.countForJobs({ id: owner }, new Date(0))).toEqual({ running: 0, failed: 1 });
  });
});
