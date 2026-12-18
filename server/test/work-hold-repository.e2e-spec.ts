/**
 * The work hold and the deferred request attempts against a real Postgres: the constraints the deploy relies on
 * (one active hold, an end time exactly when it ended), expiry, acknowledgement and an admin's lift, and a deferral
 * that stays in place while its attempt runs, is put back in line when deferred again, is taken up again once its
 * claim is stale, and goes with its request. The unit tests mock these repositories; these run their SQL.
 */
import { randomUUID } from 'crypto';

import { eq, inArray, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { RequestAutomationDeferralRepository } from '../src/modules/book-request/fulfillment/request-automation-deferral.repository';
import { WorkHoldRepository } from '../src/modules/work-hold/work-hold.repository';

type Db = NodePgDatabase<typeof schema>;

describe('Work hold and deferral queries (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let holds: WorkHoldRepository;
  let deferrals: RequestAutomationDeferralRepository;
  const run = randomUUID().slice(0, 8);
  const holdIds: string[] = [];
  let userId: number;

  async function hold(expiresIn: string): Promise<string> {
    const [row] = await db
      .insert(schema.workHolds)
      .values({ reason: 'deploy', heldBy: `e2e-${run}`, expiresAt: sql`now() + ${expiresIn}::interval` })
      .returning({ id: schema.workHolds.id });
    holdIds.push(row!.id);
    return row!.id;
  }

  async function statusOf(id: string) {
    const [row] = await db.select().from(schema.workHolds).where(eq(schema.workHolds.id, id));
    return row!;
  }

  async function request(): Promise<number> {
    const [row] = await db
      .insert(schema.bookRequests)
      .values({ userId, mediaKind: 'ebook', title: `Hold ${run}`, status: 'approved', dedupeKey: `hold-${run}-${randomUUID()}` })
      .returning({ id: schema.bookRequests.id });
    return row!.id;
  }

  async function deferred() {
    return db.select().from(schema.requestAutomationDeferrals).orderBy(schema.requestAutomationDeferrals.createdAt);
  }

  beforeAll(async () => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    holds = new WorkHoldRepository(db as never);
    deferrals = new RequestAutomationDeferralRepository(db as never);
    const [user] = await db
      .insert(schema.users)
      .values({ username: `hold-${run}`, name: 'Hold', passwordHash: 'x', active: true, isSuperuser: true })
      .returning({ id: schema.users.id });
    userId = user!.id;
  });

  beforeEach(async () => {
    await db.delete(schema.requestAutomationDeferrals);
    await db
      .update(schema.workHolds)
      .set({ status: 'released', endedAt: sql`now()`, endReason: 'e2e' })
      .where(eq(schema.workHolds.status, 'active'));
  });

  afterAll(async () => {
    if (holdIds.length) await db.delete(schema.workHolds).where(inArray(schema.workHolds.id, holdIds));
    await db.delete(schema.bookRequests).where(eq(schema.bookRequests.userId, userId));
    await db.delete(schema.users).where(eq(schema.users.id, userId));
    await pool.end();
  });

  it('allows one active hold at a time, and an end time exactly when a hold has ended', async () => {
    // Drizzle wraps the driver's error; the constraint Postgres names is on its cause.
    const refusedBy = (constraint: string) => ({ cause: expect.objectContaining({ constraint }) });
    const first = await hold('30 minutes');
    await expect(hold('30 minutes')).rejects.toMatchObject(refusedBy('work_holds_one_active_idx'));
    await expect(db.update(schema.workHolds).set({ status: 'released' }).where(eq(schema.workHolds.id, first))).rejects.toMatchObject(
      refusedBy('work_holds_ended_chk'),
    );
    await expect(
      db
        .update(schema.workHolds)
        .set({ endedAt: sql`now()` })
        .where(eq(schema.workHolds.id, first)),
    ).rejects.toMatchObject(refusedBy('work_holds_ended_chk'));
  });

  it('reads the active hold, acknowledges it once, and lets an admin lift it', async () => {
    const id = await hold('30 minutes');
    expect(await holds.findActive()).toMatchObject({ id, acknowledgedAt: null });

    await holds.acknowledge(id);
    const acknowledgedAt = (await statusOf(id)).acknowledgedAt;
    expect(acknowledgedAt).toBeInstanceOf(Date);
    await holds.acknowledge(id);
    expect((await statusOf(id)).acknowledgedAt).toEqual(acknowledgedAt);

    expect(await holds.lift(id, userId)).toBe(true);
    expect(await statusOf(id)).toMatchObject({ status: 'cancelled', endedByUserId: userId, endReason: 'lifted' });
    expect(await holds.lift(id, userId)).toBe(false);
    expect(await holds.findActive()).toBeNull();
  });

  it('expires a hold past its time, never reads it as active, and then lets a new one be taken', async () => {
    const stale = await hold('-1 minute');
    expect(await holds.findActive()).toBeNull();
    expect(await holds.expireStale()).toEqual([stale]);
    expect(await statusOf(stale)).toMatchObject({ status: 'expired', endReason: 'expired' });
    const fresh = await hold('30 minutes');
    expect((await holds.findActive())?.id).toBe(fresh);
  });

  it('keeps a deferral while its attempt runs and removes it only with that claim', async () => {
    const requestId = await request();
    await deferrals.defer(requestId, 'approval');
    await deferrals.defer(requestId, 'retry');

    const claimed = await deferrals.claimNext(new Date(Date.now() - 60_000));
    expect(claimed).toMatchObject({ requestId, trigger: 'approval' });
    expect(await deferred()).toHaveLength(1);
    expect(await deferrals.claimNext(new Date(Date.now() - 60_000))).toBeNull();

    await deferrals.finish(requestId, randomUUID());
    expect(await deferred()).toHaveLength(1);
    await deferrals.finish(requestId, claimed!.claim);
    expect(await deferred()).toHaveLength(0);
  });

  it('keeps a request deferred again while its attempt ran, and puts it back in line', async () => {
    const requestId = await request();
    await deferrals.defer(requestId, 'approval');
    const claimed = await deferrals.claimNext(new Date(Date.now() - 60_000));

    await deferrals.defer(requestId, 'approval');
    await deferrals.finish(requestId, claimed!.claim);

    expect(await deferred()).toMatchObject([{ requestId, claimId: null, claimedAt: null }]);
    expect(await deferrals.claimNext(new Date(Date.now() - 60_000))).toMatchObject({ requestId });
  });

  it('takes up again a deferral whose claim is older than the given time, as after a crash', async () => {
    const requestId = await request();
    await deferrals.defer(requestId, 'periodic');
    const crashed = await deferrals.claimNext(new Date(Date.now() - 60_000));

    const later = await deferrals.claimNext(new Date(Date.now() + 60_000));
    expect(later).toMatchObject({ requestId, trigger: 'periodic' });
    expect(later!.claim).not.toBe(crashed!.claim);

    await deferrals.finish(requestId, crashed!.claim);
    expect(await deferred()).toHaveLength(1);
    await deferrals.finish(requestId, later!.claim);
    expect(await deferred()).toHaveLength(0);
  });

  it('claims the oldest deferral first and drops a deferral with its request', async () => {
    const first = await request();
    const second = await request();
    await deferrals.defer(first, 'approval');
    await deferrals.defer(second, 'auto_approval');

    expect(await deferrals.claimNext(new Date(Date.now() - 60_000))).toMatchObject({ requestId: first });
    await db.delete(schema.bookRequests).where(eq(schema.bookRequests.id, second));
    expect(await deferred()).toMatchObject([{ requestId: first }]);
  });
});
