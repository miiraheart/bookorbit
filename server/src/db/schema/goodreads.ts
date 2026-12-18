import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  serial,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

import { users } from './auth';
import { books } from './books';

/** One followed Goodreads source of a user: her own account, another member's public shelves, or a Listopia list. */
export const goodreadsSources = pgTable(
  'goodreads_sources',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** `me`, `user-<ref>` or `list-<ref>`: the id the pages and the sync script use. */
    slug: varchar('slug', { length: 64 }).notNull(),
    kind: varchar('kind', { length: 10 }).notNull(),
    ref: varchar('ref', { length: 32 }),
    name: varchar('name', { length: 120 }).notNull(),
    nameLocked: boolean('name_locked').notNull().default(false),
    own: boolean('own').notNull().default(false),
    /** Who reads this source from Goodreads while the sync moves into the app: the cron script, or the app. */
    syncEngine: varchar('sync_engine', { length: 8 }).notNull().default('script'),
    /** Whether Goodreads statuses, ratings and collections are written into this user's library. */
    readingStateMode: varchar('reading_state_mode', { length: 8 }).notNull().default('off'),
    /** When the first import landed: books already there then are never new. */
    baselineAt: timestamp('baseline_at', { withTimezone: true }),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    previousSyncedAt: timestamp('previous_synced_at', { withTimezone: true }),
    lastErrorCode: varchar('last_error_code', { length: 32 }),
    lastErrorMessage: varchar('last_error_message', { length: 500 }),
    lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
    /** "Sync now" for the cron script, which polls for it. */
    syncRequestedAt: timestamp('sync_requested_at', { withTimezone: true }),
    /** Her first Confirm of the read sync's preview, or the latest after it was turned off; null before. */
    readSyncConfirmedAt: timestamp('read_sync_confirmed_at', { withTimezone: true }),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('goodreads_sources_user_slug_uidx').on(t.userId, t.slug),
    uniqueIndex('goodreads_sources_user_own_uidx')
      .on(t.userId)
      .where(sql`${t.own}`),
    check('goodreads_sources_kind_chk', sql`${t.kind} in ('user', 'list')`),
    check('goodreads_sources_sync_engine_chk', sql`${t.syncEngine} in ('script', 'app')`),
    check('goodreads_sources_reading_state_mode_chk', sql`${t.readingStateMode} in ('off', 'shadow', 'on')`),
  ],
);

/** One book on a source's shelves. A book that leaves Goodreads keeps its row, marked removed, so it is not new when it returns. */
export const goodreadsItems = pgTable(
  'goodreads_items',
  {
    id: serial('id').primaryKey(),
    sourceId: integer('source_id')
      .notNull()
      .references(() => goodreadsSources.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    itemKey: varchar('item_key', { length: 64 }).notNull(),
    goodreadsId: varchar('goodreads_id', { length: 64 }),
    title: varchar('title', { length: 500 }).notNull(),
    authors: text('authors')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Title and authors in one string, for the accent-blind search index. */
    searchText: text('search_text').notNull().default(''),
    rating: smallint('rating'),
    isbn13: varchar('isbn13', { length: 20 }),
    coverUrl: varchar('cover_url', { length: 2048 }),
    readAt: date('read_at'),
    shelves: text('shelves')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp('removed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('goodreads_items_source_key_uidx').on(t.sourceId, t.itemKey),
    index('goodreads_items_source_seen_idx')
      .on(t.sourceId, t.firstSeenAt.desc(), t.id.desc())
      .where(sql`${t.removedAt} is null`),
    index('goodreads_items_shelves_idx').using('gin', t.shelves),
    index('goodreads_items_user_goodreads_id_idx').on(t.userId, t.goodreadsId),
    index('goodreads_items_search_trgm_idx').using('gin', sql`public.bookorbit_unaccent(${t.searchText}) gin_trgm_ops`),
    check('goodreads_items_rating_chk', sql`${t.rating} is null or ${t.rating} between 1 and 5`),
  ],
);

/** The library copies a Goodreads book was matched to. Follows merges and deletes through its foreign keys. */
export const goodreadsItemBooks = pgTable(
  'goodreads_item_books',
  {
    itemId: integer('item_id')
      .notNull()
      .references(() => goodreadsItems.id, { onDelete: 'cascade' }),
    bookId: integer('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.bookId] }), index('goodreads_item_books_book_idx').on(t.bookId)],
);

export const GOODREADS_SYNC_RUN_STATUSES = ['running', 'paused', 'completed', 'failed', 'cancelled'] as const;
export type GoodreadsSyncRunStatus = (typeof GOODREADS_SYNC_RUN_STATUSES)[number];
export type GoodreadsSyncRunTrigger = 'manual' | 'scheduled' | 'source-added' | 'retry';

/**
 * One pass of a user's Goodreads sync over the sources the app reads. A pass that meets Goodreads' bot
 * check or a lasting throttle waits as paused until the shared pause ends; a sync asked for during a
 * pass is noted on it (`againRequestedAt`) and runs as the next pass, so no request is lost.
 */
export const goodreadsSyncRuns = pgTable(
  'goodreads_sync_runs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    trigger: varchar('trigger', { length: 16 }).$type<GoodreadsSyncRunTrigger>().notNull(),
    status: varchar('status', { length: 16 }).$type<GoodreadsSyncRunStatus>().notNull().default('running'),
    sourcesTotal: integer('sources_total').notNull().default(0),
    sourcesDone: integer('sources_done').notNull().default(0),
    sourcesFailed: integer('sources_failed').notNull().default(0),
    itemsRead: integer('items_read').notNull().default(0),
    errorCode: varchar('error_code', { length: 32 }),
    againRequestedAt: timestamp('again_requested_at', { withTimezone: true }),
    retryAt: timestamp('retry_at', { withTimezone: true }),
    pausedAt: timestamp('paused_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (t) => [
    // One unfinished pass per account: a second request joins it instead of racing it.
    uniqueIndex('goodreads_sync_runs_user_unfinished_uidx')
      .on(t.userId)
      .where(sql`${t.status} in ('running', 'paused')`),
    index('goodreads_sync_runs_status_created_idx').on(t.status, t.createdAt),
    index('goodreads_sync_runs_finished_idx').on(sql`${t.finishedAt} desc`, sql`${t.id} desc`),
    index('goodreads_sync_runs_user_finished_idx').on(t.userId, sql`${t.finishedAt} desc`, sql`${t.id} desc`),
    check('goodreads_sync_runs_status_chk', sql`${t.status} in ('running', 'paused', 'completed', 'failed', 'cancelled')`),
    check('goodreads_sync_runs_trigger_chk', sql`${t.trigger} in ('manual', 'scheduled', 'source-added', 'retry')`),
  ],
);

export type GoodreadsSyncRun = typeof goodreadsSyncRuns.$inferSelect;

export type GoodreadsReadSyncTrigger = 'catch-up' | 'sync';

/**
 * Every status the Goodreads read sync wrote: the log on the Goodreads page, and the rule that a copy is marked at
 * most once, so a copy she sets back is never marked again.
 */
export const goodreadsReadingWrites = pgTable(
  'goodreads_reading_writes',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: integer('book_id').references(() => books.id, { onDelete: 'set null' }),
    itemId: integer('item_id').references(() => goodreadsItems.id, { onDelete: 'set null' }),
    goodreadsId: varchar('goodreads_id', { length: 64 }),
    /** The library title when it was written, so the log still reads after the book is gone. */
    title: varchar('title', { length: 500 }).notNull(),
    trigger: varchar('trigger', { length: 10 }).$type<GoodreadsReadSyncTrigger>().notNull(),
    fromStatus: varchar('from_status', { length: 20 }),
    toStatus: varchar('to_status', { length: 20 }).notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('goodreads_reading_writes_user_book_uidx')
      .on(t.userId, t.bookId)
      .where(sql`${t.bookId} is not null`),
    index('goodreads_reading_writes_user_at_idx').on(t.userId, sql`${t.at} desc`, sql`${t.id} desc`),
    check('goodreads_reading_writes_trigger_chk', sql`${t.trigger} in ('catch-up', 'sync')`),
  ],
);

export type GoodreadsReadingWrite = typeof goodreadsReadingWrites.$inferSelect;
