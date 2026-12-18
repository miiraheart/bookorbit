import { sql } from 'drizzle-orm';
import { check, pgTable, smallint, timestamp } from 'drizzle-orm/pg-core';

/**
 * The shared Goodreads pause, one row for the whole app. A bot challenge or a lasting throttle pauses every
 * Goodreads caller for hours; keeping the end here means a restart in that window does not knock again at once.
 */
export const goodreadsPace = pgTable(
  'goodreads_pace',
  {
    id: smallint('id').primaryKey().default(1),
    pausedUntil: timestamp('paused_until', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('goodreads_pace_single_row_chk', sql`${t.id} = 1`)],
);
