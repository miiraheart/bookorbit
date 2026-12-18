import { sql } from 'drizzle-orm';
import { index, integer, pgTable, serial, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import type { ReadAlongAutoBuildStatus, ReadAlongStatesRefreshStatus, ReadAlongStatesRefreshTrigger } from '@bookorbit/types';

import { users } from './auth';
import { books } from './books';

/** One refresh of the read-along state of every book (the cover marks and the library filters read it). */
export const readAlongStateRefreshes = pgTable(
  'read_along_state_refreshes',
  {
    id: serial('id').primaryKey(),
    status: varchar('status', { length: 16 }).$type<ReadAlongStatesRefreshStatus>().notNull().default('queued'),
    trigger: varchar('trigger', { length: 16 }).$type<ReadAlongStatesRefreshTrigger>().notNull(),
    pairs: integer('pairs'),
    suggestions: integer('suggestions'),
    built: integer('built'),
    errorCode: varchar('error_code', { length: 50 }),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /** Set when a person retried it from the Jobs area, so it leaves the Failed list. */
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (t) => [
    index('read_along_state_refreshes_status_idx').on(t.status, t.createdAt),
    index('read_along_state_refreshes_finished_idx').on(t.finishedAt),
    // At most one refresh waits: every one asked for while it waits is the same one.
    uniqueIndex('read_along_state_refreshes_one_queued_idx')
      .on(t.status)
      .where(sql`${t.status} = 'queued'`),
  ],
);

/** One try of the "build automatically" setting to queue the read-along of a pair just made. */
export const readAlongAutoBuilds = pgTable(
  'read_along_auto_builds',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    audiobookBookId: integer('audiobook_book_id').references(() => books.id, { onDelete: 'set null' }),
    ebookBookId: integer('ebook_book_id').references(() => books.id, { onDelete: 'set null' }),
    status: varchar('status', { length: 16 }).$type<ReadAlongAutoBuildStatus>().notNull().default('running'),
    readAlongJobId: varchar('read_along_job_id', { length: 64 }),
    errorCode: varchar('error_code', { length: 50 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (t) => [index('read_along_auto_builds_user_idx').on(t.userId, t.createdAt), index('read_along_auto_builds_status_idx').on(t.status, t.finishedAt)],
);
