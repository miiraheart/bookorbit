import { sql } from 'drizzle-orm';
import { check, integer, pgTable, primaryKey, timestamp, varchar } from 'drizzle-orm/pg-core';

import { users } from './auth';
import { bookSeries } from './series';

/**
 * A reader's own order for a series: each row moves one position to be read after another, or first
 * when `read_after` is null. Positions are on the volume line and stored in one spelling ("2", not
 * "02"). Every other position keeps its series order.
 */
export const seriesReadingOrder = pgTable(
  'series_reading_order',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    seriesId: integer('series_id')
      .notNull()
      .references(() => bookSeries.id, { onDelete: 'cascade' }),
    position: varchar('position', { length: 20 }).notNull(),
    readAfter: varchar('read_after', { length: 20 }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.seriesId, t.position] }),
    check('series_reading_order_position_format_chk', sql`${t.position} ~ '^[0-9]+([.][0-9]+)?$'`),
    check('series_reading_order_read_after_format_chk', sql`${t.readAfter} is null or ${t.readAfter} ~ '^[0-9]+([.][0-9]+)?$'`),
    check('series_reading_order_not_self_chk', sql`${t.readAfter} is null or ${t.readAfter} <> ${t.position}`),
  ],
);

export type SeriesReadingOrderRow = typeof seriesReadingOrder.$inferSelect;
