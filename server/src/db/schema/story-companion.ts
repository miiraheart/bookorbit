import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, primaryKey, smallint, timestamp, varchar } from 'drizzle-orm/pg-core';
import type { ReadStatus } from '@bookorbit/types';

import { users } from './auth';
import { books } from './books';

/**
 * Where somebody said she is in a book, for Constellations: a section (the guide's spine index) or
 * the whole book. It holds until she marks the book read herself when it was not finished as she set it
 * (`override_status`, the status then). Sections are
 * spine indexes of one text, so the place keeps the text key it was set against and counts for no other.
 */
export const companionPositions = pgTable(
  'companion_positions',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: integer('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    textKey: varchar('text_key', { length: 64 }).notNull(),
    overrideS: smallint('override_s'),
    overrideWhole: boolean('override_whole').notNull().default(false),
    overrideSetAt: timestamp('override_set_at', { withTimezone: true }).notNull().defaultNow(),
    overrideStatus: varchar('override_status', { length: 20 }).$type<ReadStatus>(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.bookId] }),
    index('companion_positions_book_id_idx').on(t.bookId),
    check('companion_positions_override_chk', sql`(${t.overrideS} is null) = ${t.overrideWhole}`),
    check('companion_positions_override_s_chk', sql`${t.overrideS} is null or ${t.overrideS} >= 0`),
  ],
);

export type CompanionPositionRow = typeof companionPositions.$inferSelect;
