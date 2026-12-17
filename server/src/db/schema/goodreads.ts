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
