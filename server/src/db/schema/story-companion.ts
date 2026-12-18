import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, primaryKey, smallint, timestamp, varchar } from 'drizzle-orm/pg-core';
import type { ReadStatus } from '@bookorbit/types';

import { users } from './auth';
import { books } from './books';

/**
 * Where somebody is in a book, for Constellations. Sections are the guide's spine indexes.
 * `override_*` is where she said she is, holding until a read of the book finishes on a later day.
 * `confirmed_s` is the last story section her reader has shown she finished; it only moves forward.
 * A reader position far past it with little reading time logged waits in `pending_jump_s` for her
 * yes; one she said no to is kept in `refused_jump_s`, so the same jump is not asked again. Sections are
 * spine indexes of one text, so the row keeps the text key it was written for and counts for no other.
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
    overrideSetAt: timestamp('override_set_at', { withTimezone: true }),
    /** Her read status as she set the place: a finish she marks herself later replaces the place, one before it never. */
    overrideStatus: varchar('override_status', { length: 20 }).$type<ReadStatus>(),
    confirmedS: smallint('confirmed_s'),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    pendingJumpS: smallint('pending_jump_s'),
    refusedJumpS: smallint('refused_jump_s'),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.bookId] }),
    index('companion_positions_book_id_idx').on(t.bookId),
    check('companion_positions_override_chk', sql`not (${t.overrideWhole} and ${t.overrideS} is not null)`),
    check('companion_positions_override_set_chk', sql`(${t.overrideWhole} or ${t.overrideS} is not null) = (${t.overrideSetAt} is not null)`),
    check(
      'companion_positions_sections_chk',
      sql`coalesce(${t.overrideS}, 0) >= 0 and coalesce(${t.confirmedS}, 0) >= 0 and coalesce(${t.pendingJumpS}, 0) >= 0 and coalesce(${t.refusedJumpS}, 0) >= 0`,
    ),
    check('companion_positions_confirmed_chk', sql`(${t.confirmedS} is null) = (${t.confirmedAt} is null)`),
  ],
);

export type CompanionPositionRow = typeof companionPositions.$inferSelect;
