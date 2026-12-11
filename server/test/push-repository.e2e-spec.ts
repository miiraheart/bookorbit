/**
 * Push storage against a real Postgres: the endpoint upsert that moves a browser to whoever signs
 * in on it, the 20-per-user cap, scoped deletes, delivery bookkeeping and failure pruning, who counts
 * as a target, and the single VAPID row. The unit tests mock the repository; these run its SQL.
 */
import { randomUUID } from 'crypto';

import { eq, inArray, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { Permission } from '@bookorbit/types';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { PushRepository } from '../src/modules/push/push.repository';
import { PUSH_FAILURE_PRUNE_POLICY } from '../src/modules/push/push.service';

type Db = NodePgDatabase<typeof schema>;

describe('Push queries (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let repo: PushRepository;
  const run = randomUUID().slice(0, 8);
  const userIds: number[] = [];
  const endpoint = (name: string) => `https://fcm.googleapis.com/fcm/send/${run}-${name}`;
  const input = (name: string) => ({ endpoint: endpoint(name), p256dh: `p-${name}`, auth: `a-${name}`, userAgent: 'Safari' });

  async function user(name: string, opts: { permissions?: string[]; active?: boolean; isSuperuser?: boolean } = {}) {
    const [row] = await db
      .insert(schema.users)
      .values({ username: `push-${run}-${name}`, name, passwordHash: 'x', active: opts.active ?? true, isSuperuser: opts.isSuperuser ?? false })
      .returning({ id: schema.users.id });
    userIds.push(row!.id);
    const permissions = opts.permissions ?? [Permission.NotificationAccess];
    if (permissions.length > 0)
      await db.insert(schema.userPermissions).values(permissions.map((permissionName) => ({ userId: row!.id, permissionName })));
    return row!.id;
  }

  async function subscriptionsOf(userId: number) {
    return db.select().from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, userId));
  }

  beforeAll(() => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    repo = new PushRepository(db as never);
  });

  afterAll(async () => {
    if (userIds.length) await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    await pool.end();
  });

  it('moves an endpoint to the user who registers it last and resets its failure count', async () => {
    const first = await user('first');
    const second = await user('second');
    await repo.upsertSubscription(first, input('shared'));
    const [row] = await subscriptionsOf(first);
    await repo.recordOutcomes({ succeeded: [], failed: [row!.id], expired: [] }, PUSH_FAILURE_PRUNE_POLICY);

    await repo.upsertSubscription(second, { ...input('shared'), p256dh: 'p-new' });

    expect(await subscriptionsOf(first)).toEqual([]);
    expect(await subscriptionsOf(second)).toEqual([expect.objectContaining({ id: row!.id, p256dh: 'p-new', failureCount: 0 })]);
  });

  it('keeps the 20 most recent subscriptions of a user and leaves other users alone', async () => {
    const heavy = await user('heavy');
    const other = await user('other');
    await repo.upsertSubscription(other, input('other-device'));
    for (let i = 0; i < 22; i++) {
      await repo.upsertSubscription(heavy, input(`d${i}`));
      await db.execute(sql`select pg_sleep(0.002)`);
    }
    const oldest = (await subscriptionsOf(heavy)).find((s) => s.endpoint === endpoint('d0'))!;
    await repo.recordOutcomes({ succeeded: [oldest.id], failed: [], expired: [] }, PUSH_FAILURE_PRUNE_POLICY);

    const pruned = await repo.pruneUserSubscriptions(heavy, 20);

    const kept = (await subscriptionsOf(heavy)).map((s) => s.endpoint);
    expect(pruned).toBe(2);
    expect(kept).toHaveLength(20);
    expect(kept).toContain(endpoint('d0'));
    expect(kept).not.toContain(endpoint('d1'));
    expect(kept).not.toContain(endpoint('d2'));
    expect(await subscriptionsOf(other)).toHaveLength(1);
  });

  it('deletes an endpoint only for its owner', async () => {
    const owner = await user('owner');
    const stranger = await user('stranger');
    await repo.upsertSubscription(owner, input('mine'));

    expect(await repo.deleteSubscription(stranger, endpoint('mine'))).toBe(false);
    expect(await subscriptionsOf(owner)).toHaveLength(1);
    expect(await repo.deleteSubscription(owner, endpoint('mine'))).toBe(true);
    expect(await subscriptionsOf(owner)).toEqual([]);
  });

  it('targets active users with notification access or superuser rights only', async () => {
    const reader = await user('reader');
    const admin = await user('admin', { permissions: [], isSuperuser: true });
    const noAccess = await user('no-access', { permissions: [] });
    const inactive = await user('inactive', { active: false });
    for (const [id, name] of [
      [reader, 't-reader'],
      [admin, 't-admin'],
      [noAccess, 't-none'],
      [inactive, 't-inactive'],
    ] as const) {
      await repo.upsertSubscription(id, input(name));
    }

    const targets = await repo.findTargets([reader, admin, noAccess, inactive]);

    expect(targets.map((t) => t.endpoint).sort()).toEqual([endpoint('t-admin'), endpoint('t-reader')].sort());
    expect(targets.find((t) => t.userId === reader)).toMatchObject({ p256dh: 'p-t-reader', auth: 'a-t-reader' });
  });

  it('records delivery outcomes: success stamps, failures count up, expired rows go', async () => {
    const id = await user('outcomes');
    await repo.upsertSubscription(id, input('ok'));
    await repo.upsertSubscription(id, input('flaky'));
    await repo.upsertSubscription(id, input('gone'));
    const byEndpoint = new Map((await subscriptionsOf(id)).map((s) => [s.endpoint, s.id]));

    await repo.recordOutcomes(
      {
        succeeded: [byEndpoint.get(endpoint('ok'))!],
        failed: [byEndpoint.get(endpoint('flaky'))!],
        expired: [byEndpoint.get(endpoint('gone'))!],
      },
      PUSH_FAILURE_PRUNE_POLICY,
    );
    await repo.recordOutcomes({ succeeded: [], failed: [byEndpoint.get(endpoint('flaky'))!], expired: [] }, PUSH_FAILURE_PRUNE_POLICY);

    const rows = new Map((await subscriptionsOf(id)).map((s) => [s.endpoint, s]));
    expect(rows.has(endpoint('gone'))).toBe(false);
    expect(rows.get(endpoint('ok'))).toMatchObject({ failureCount: 0, lastSuccessAt: expect.any(Date) });
    expect(rows.get(endpoint('flaky'))).toMatchObject({ failureCount: 2, lastSuccessAt: null });
  });

  it('prunes a failing device at 10 failures only when nothing reached it for 7 days', async () => {
    const id = await user('prune');
    const other = await user('prune-other');
    const names = ['old-ninth', 'old-tenth', 'recent-success', 'new-never', 'stale-success'];
    for (const name of names) await repo.upsertSubscription(id, input(name));
    await repo.upsertSubscription(other, input('other-old'));
    const ids = new Map([...(await subscriptionsOf(id)), ...(await subscriptionsOf(other))].map((s) => [s.endpoint, s.id]));
    const age = (name: string, failureCount: number, created: string, success: string | null) =>
      db
        .update(schema.pushSubscriptions)
        .set({
          failureCount,
          createdAt: sql`now() - ${created}::interval`,
          lastSuccessAt: success === null ? null : sql`now() - ${success}::interval`,
        })
        .where(eq(schema.pushSubscriptions.id, ids.get(endpoint(name))!));
    await age('old-ninth', 8, '30 days', null);
    await age('old-tenth', 9, '30 days', null);
    await age('recent-success', 9, '30 days', '1 day');
    await age('new-never', 9, '1 day', null);
    await age('stale-success', 9, '30 days', '8 days');
    await age('other-old', 20, '30 days', null);

    const { pruned } = await repo.recordOutcomes(
      { succeeded: [], failed: names.map((name) => ids.get(endpoint(name))!), expired: [] },
      PUSH_FAILURE_PRUNE_POLICY,
    );

    const left = new Map((await subscriptionsOf(id)).map((s) => [s.endpoint, s.failureCount]));
    expect(pruned).toBe(2);
    expect(left).toEqual(
      new Map([
        [endpoint('old-ninth'), 9],
        [endpoint('recent-success'), 10],
        [endpoint('new-never'), 10],
      ]),
    );
    expect(await subscriptionsOf(other)).toEqual([expect.objectContaining({ failureCount: 20 })]);
  });

  it('keeps the first VAPID key pair when a second one is offered', async () => {
    const first = await repo.insertVapidKeysIfAbsent(`pub-${run}`, `priv-${run}`);
    const second = await repo.insertVapidKeysIfAbsent('other-pub', 'other-priv');

    expect(second).toEqual(first);
    expect(await db.$count(schema.pushVapidKeys)).toBe(1);
  });

  it('drops subscriptions with the user', async () => {
    const leaving = await user('leaving');
    await repo.upsertSubscription(leaving, input('leaving'));

    await db.delete(schema.users).where(eq(schema.users.id, leaving));

    expect(await subscriptionsOf(leaving)).toEqual([]);
  });
});
