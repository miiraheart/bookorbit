import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, real, serial, text, timestamp, unique, uniqueIndex, varchar } from 'drizzle-orm/pg-core';

import { books } from './books';
import { users } from './auth';

export const storygraphUserSettings = pgTable('storygraph_user_settings', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' })
    .unique(),
  sessionCookie: varchar('session_cookie', { length: 4096 }).notNull(),
  rememberToken: varchar('remember_token', { length: 4096 }).notNull(),
  enabled: boolean('enabled').notNull().default(true),
  bookSyncMode: varchar('book_sync_mode', { length: 20 }).notNull().default('all_eligible'),
  autoSyncOnStatusChange: boolean('auto_sync_on_status_change').notNull().default(true),
  autoSyncOnProgressUpdate: boolean('auto_sync_on_progress_update').notNull().default(true),
  excludedLibraryIds: integer('excluded_library_ids')
    .array()
    .notNull()
    .default(sql`'{}'::integer[]`),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdateFn(() => new Date()),
});

export const storygraphBookState = pgTable(
  'storygraph_book_state',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: integer('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    storygraphBookId: varchar('storygraph_book_id', { length: 64 }),
    matchMethod: varchar('match_method', { length: 20 }),
    matchError: text('match_error'),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    lastSyncedStatus: varchar('last_synced_status', { length: 20 }),
    lastSyncedProgress: real('last_synced_progress'),
    syncError: text('sync_error'),
    syncOverride: varchar('sync_override', { length: 20 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    unique('storygraph_book_state_user_book_uidx').on(t.userId, t.bookId),
    index('storygraph_book_state_book_id_idx').on(t.bookId),
    index('storygraph_book_state_user_sync_override_idx').on(t.userId, t.syncOverride, t.bookId),
    index('storygraph_book_state_user_sync_error_idx')
      .on(t.userId, t.bookId)
      .where(sql`${t.syncError} is not null`),
  ],
);

export const STORYGRAPH_SYNC_RUN_STATUSES = ['running', 'paused', 'completed', 'failed', 'cancelled'] as const;
export type StorygraphSyncRunStatus = (typeof STORYGRAPH_SYNC_RUN_STATUSES)[number];
export type StorygraphSyncRunTrigger = 'manual' | 'auto' | 'retry';

/** One push of an account's books to StoryGraph, so the Jobs page can show it waiting out a bot check, running or ended. */
export const storygraphSyncRuns = pgTable(
  'storygraph_sync_runs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    trigger: varchar('trigger', { length: 10 }).$type<StorygraphSyncRunTrigger>().notNull(),
    status: varchar('status', { length: 20 }).$type<StorygraphSyncRunStatus>().notNull().default('running'),
    totalBooks: integer('total_books').notNull().default(0),
    processedBooks: integer('processed_books').notNull().default(0),
    syncedBooks: integer('synced_books').notNull().default(0),
    skippedBooks: integer('skipped_books').notNull().default(0),
    failedBooks: integer('failed_books').notNull().default(0),
    errorCode: varchar('error_code', { length: 50 }),
    /** Set while paused: when the bot check pause ends and the run picks up again. */
    retryAt: timestamp('retry_at', { withTimezone: true }),
    pausedAt: timestamp('paused_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (t) => [
    // One unfinished run per account: a second sync joins it instead of racing it.
    uniqueIndex('storygraph_sync_runs_user_unfinished_uidx')
      .on(t.userId)
      .where(sql`${t.status} in ('running', 'paused')`),
    index('storygraph_sync_runs_status_created_idx').on(t.status, t.createdAt),
    index('storygraph_sync_runs_finished_idx').on(sql`${t.finishedAt} desc`, sql`${t.id} desc`),
    index('storygraph_sync_runs_user_finished_idx').on(t.userId, sql`${t.finishedAt} desc`, sql`${t.id} desc`),
    check('storygraph_sync_runs_status_chk', sql`${t.status} in ('running', 'paused', 'completed', 'failed', 'cancelled')`),
    check('storygraph_sync_runs_trigger_chk', sql`${t.trigger} in ('manual', 'auto', 'retry')`),
  ],
);

/**
 * StoryGraph's bot check blocks the server's address, so its pause is one row for the whole server,
 * kept across restarts. No row: StoryGraph answers.
 */
export const storygraphServerBlock = pgTable(
  'storygraph_server_block',
  {
    id: integer('id').primaryKey().default(1),
    detectedAt: timestamp('detected_at', { withTimezone: true }).notNull(),
    retryAt: timestamp('retry_at', { withTimezone: true }).notNull(),
    /** Bot checks in a row; each doubles the pause. */
    step: integer('step').notNull(),
  },
  (t) => [check('storygraph_server_block_single_row_chk', sql`${t.id} = 1`), check('storygraph_server_block_step_chk', sql`${t.step} >= 1`)],
);

export type StorygraphUserSetting = typeof storygraphUserSettings.$inferSelect;
export type NewStorygraphUserSetting = typeof storygraphUserSettings.$inferInsert;
export type StorygraphBookState = typeof storygraphBookState.$inferSelect;
export type NewStorygraphBookState = typeof storygraphBookState.$inferInsert;
export type StorygraphSyncRun = typeof storygraphSyncRuns.$inferSelect;
export type StorygraphServerBlockRow = typeof storygraphServerBlock.$inferSelect;
