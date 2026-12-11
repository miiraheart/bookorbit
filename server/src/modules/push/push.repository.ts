import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, notInArray, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Permission } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { pushSubscriptions, pushVapidKeys, userPermissions, users } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

const VAPID_KEYS_ROW_ID = 1;

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string | null;
}

export interface PushTarget {
  subscriptionId: number;
  userId: number;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * A failing subscription is deleted once it reached `minFailures` consecutive failures and had no
 * success for `quietDays` (counted from registration when it never succeeded).
 */
export interface PushPrunePolicy {
  minFailures: number;
  quietDays: number;
}

export interface PushOutcomes {
  succeeded: number[];
  failed: number[];
  expired: number[];
}

@Injectable()
export class PushRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async findVapidKeys() {
    const [row] = await this.db.select().from(pushVapidKeys).where(eq(pushVapidKeys.id, VAPID_KEYS_ROW_ID)).limit(1);
    return row ?? null;
  }

  /** First writer wins, so two instances starting together still sign with one key pair. */
  async insertVapidKeysIfAbsent(publicKey: string, privateKey: string) {
    await this.db.insert(pushVapidKeys).values({ id: VAPID_KEYS_ROW_ID, publicKey, privateKey }).onConflictDoNothing();
    return this.findVapidKeys();
  }

  /** An endpoint belongs to one browser profile, so registering it again moves it to whoever is signed in now. */
  async upsertSubscription(userId: number, input: PushSubscriptionInput): Promise<void> {
    await this.db
      .insert(pushSubscriptions)
      .values({ userId, ...input })
      .onConflictDoUpdate({
        target: pushSubscriptions.endpoint,
        set: { userId, p256dh: input.p256dh, auth: input.auth, userAgent: input.userAgent, createdAt: sql`now()`, failureCount: 0 },
      });
  }

  /** Keeps the `keep` most recently registered or delivered subscriptions of a user. */
  async pruneUserSubscriptions(userId: number, keep: number): Promise<number> {
    const recent = sql`greatest(${pushSubscriptions.createdAt}, coalesce(${pushSubscriptions.lastSuccessAt}, ${pushSubscriptions.createdAt}))`;
    const kept = this.db
      .select({ id: pushSubscriptions.id })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId))
      .orderBy(desc(recent), desc(pushSubscriptions.id))
      .limit(keep);
    const rows = await this.db
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, userId), notInArray(pushSubscriptions.id, kept)))
      .returning({ id: pushSubscriptions.id });
    return rows.length;
  }

  async deleteSubscription(userId: number, endpoint: string): Promise<boolean> {
    const rows = await this.db
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)))
      .returning({ id: pushSubscriptions.id });
    return rows.length > 0;
  }

  /** Subscriptions of active users who still hold notification access (superusers always do). */
  async findTargets(userIds: number[]): Promise<PushTarget[]> {
    if (userIds.length === 0) return [];
    const hasNotificationAccess = sql`exists (
      select 1 from ${userPermissions}
      where ${userPermissions.userId} = ${users.id} and ${userPermissions.permissionName} = ${Permission.NotificationAccess}
    )`;
    return this.db
      .select({
        subscriptionId: pushSubscriptions.id,
        userId: pushSubscriptions.userId,
        endpoint: pushSubscriptions.endpoint,
        p256dh: pushSubscriptions.p256dh,
        auth: pushSubscriptions.auth,
      })
      .from(pushSubscriptions)
      .innerJoin(users, eq(users.id, pushSubscriptions.userId))
      .where(and(inArray(pushSubscriptions.userId, userIds), eq(users.active, true), sql`(${users.isSuperuser} or ${hasNotificationAccess})`));
  }

  async recordOutcomes({ succeeded, failed, expired }: PushOutcomes, prune: PushPrunePolicy): Promise<{ pruned: number }> {
    if (expired.length > 0) await this.db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, expired));
    if (succeeded.length > 0) {
      await this.db
        .update(pushSubscriptions)
        .set({ lastSuccessAt: sql`now()`, failureCount: 0 })
        .where(inArray(pushSubscriptions.id, succeeded));
    }
    if (failed.length > 0) {
      await this.db
        .update(pushSubscriptions)
        .set({ failureCount: sql`${pushSubscriptions.failureCount} + 1` })
        .where(inArray(pushSubscriptions.id, failed));
      const rows = await this.db
        .delete(pushSubscriptions)
        .where(
          and(
            inArray(pushSubscriptions.id, failed),
            gte(pushSubscriptions.failureCount, prune.minFailures),
            sql`coalesce(${pushSubscriptions.lastSuccessAt}, ${pushSubscriptions.createdAt}) < now() - make_interval(days => ${prune.quietDays})`,
          ),
        )
        .returning({ id: pushSubscriptions.id });
      return { pruned: rows.length };
    }
    return { pruned: 0 };
  }
}
