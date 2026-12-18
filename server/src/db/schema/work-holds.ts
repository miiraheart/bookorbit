import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import type { WorkHoldStatus } from '@bookorbit/types';

import { users } from './auth';

/**
 * One hold on new in-process work, taken by the deploy command and released by it at the end.
 * The deploy writes these rows with SQL; the app reads them, acknowledges, expires and lifts them.
 */
export const workHolds = pgTable(
  'work_holds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reason: text('reason').notNull(),
    heldBy: varchar('held_by', { length: 100 }).notNull(),
    status: varchar('status', { length: 20 }).$type<WorkHoldStatus>().notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    endedByUserId: integer('ended_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    endReason: varchar('end_reason', { length: 40 }),
  },
  (t) => [
    uniqueIndex('work_holds_one_active_idx')
      .on(t.status)
      .where(sql`${t.status} = 'active'`),
    index('work_holds_ended_idx').on(sql`${t.endedAt} desc`, sql`${t.id} desc`),
    check('work_holds_status_chk', sql`${t.status} in ('active', 'released', 'expired', 'cancelled')`),
    check('work_holds_ended_chk', sql`(${t.status} = 'active') = (${t.endedAt} is null)`),
  ],
);

export type WorkHoldRow = typeof workHolds.$inferSelect;
