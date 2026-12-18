import { index, integer, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

import { users } from './auth';

/**
 * The narration files one Watch media-overlay ticket may serve. The ticket carries only this row's id: a list of
 * every href in the token would outgrow the 16 KB header limit at about 300 files (audit V-74). A row lives as long
 * as its ticket and is removed once expired, when the next ticket is issued.
 */
export const watchOverlayTickets = pgTable(
  'watch_overlay_tickets',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: integer('book_id').notNull(),
    fileId: integer('file_id').notNull(),
    hrefs: text('hrefs').array().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('watch_overlay_tickets_expires_idx').on(t.expiresAt)],
);

export type WatchOverlayTicket = typeof watchOverlayTickets.$inferSelect;
