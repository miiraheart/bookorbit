import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';

import type { GroupRule, PlaylistFormat, PlaylistKind, PlaylistLimitPick, SortSpec } from '@bookorbit/types';
import { users } from './auth';
import { bookRequests } from './book-requests';
import { books } from './books';

export const playlists = pgTable(
  'playlists',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    icon: text('icon'),
    color: varchar('color', { length: 32 }),
    coverMode: varchar('cover_mode', { length: 10 }).notNull().default('mosaic'),
    coverVersion: integer('cover_version').notNull().default(0),
    kind: varchar('kind', { length: 10 }).$type<PlaylistKind>().notNull().default('manual'),
    filter: jsonb('filter').$type<GroupRule | null>(),
    sort: jsonb('sort').$type<SortSpec[]>().notNull().default([]),
    limitCount: integer('limit_count'),
    limitMinutes: integer('limit_minutes'),
    limitPick: varchar('limit_pick', { length: 10 }).$type<PlaylistLimitPick>().notNull().default('order'),
    targetDate: date('target_date', { mode: 'string' }),
    pinnedHome: boolean('pinned_home').notNull().default(false),
    pinnedSidebar: boolean('pinned_sidebar').notNull().default(false),
    pinOrder: integer('pin_order').notNull().default(0),
    archived: boolean('archived').notNull().default(false),
    displayOrder: integer('display_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    uniqueIndex('playlists_user_name_uidx').on(t.userId, t.name).where(sql`${t.kind} <> 'queue'`),
    uniqueIndex('playlists_user_queue_uidx').on(t.userId).where(sql`${t.kind} = 'queue'`),
    index('playlists_user_order_idx').on(t.userId, t.displayOrder),
    check('playlists_kind_chk', sql`${t.kind} in ('manual', 'smart', 'queue')`),
    check('playlists_cover_mode_chk', sql`${t.coverMode} in ('mosaic', 'custom')`),
    check('playlists_limit_pick_chk', sql`${t.limitPick} in ('order', 'random', 'oldest', 'shortest')`),
    check('playlists_limits_positive_chk', sql`(${t.limitCount} is null or ${t.limitCount} > 0) and (${t.limitMinutes} is null or ${t.limitMinutes} > 0)`),
  ],
);

export const playlistItems = pgTable(
  'playlist_items',
  {
    id: serial('id').primaryKey(),
    playlistId: integer('playlist_id')
      .notNull()
      .references(() => playlists.id, { onDelete: 'cascade' }),
    bookId: integer('book_id').references(() => books.id, { onDelete: 'set null' }),
    format: varchar('format', { length: 10 }).$type<PlaylistFormat>().notNull().default('auto'),
    position: integer('position').notNull(),
    label: varchar('label', { length: 32 }),
    note: text('note'),
    dueDate: date('due_date', { mode: 'string' }),
    wantedTitle: text('wanted_title'),
    wantedAuthor: text('wanted_author'),
    wantedIsbn: varchar('wanted_isbn', { length: 20 }),
    requestId: integer('request_id').references(() => bookRequests.id, { onDelete: 'set null' }),
    addedAt: timestamp('added_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('playlist_items_playlist_book_uidx').on(t.playlistId, t.bookId).where(sql`${t.bookId} is not null`),
    index('playlist_items_playlist_position_idx').on(t.playlistId, t.position),
    index('playlist_items_book_idx').on(t.bookId),
    check('playlist_items_format_chk', sql`${t.format} in ('auto', 'ebook', 'audiobook', 'pair')`),
    check('playlist_items_book_or_wanted_chk', sql`${t.bookId} is not null or ${t.wantedTitle} is not null`),
  ],
);

export const playlistImportRemaps = pgTable(
  'playlist_import_remaps',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sourceKey: text('source_key').notNull(),
    bookId: integer('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.sourceKey] })],
);

/** Books that left Up next because they were finished, newest first, so the queue page can offer an undo. */
export const upNextHistory = pgTable(
  'up_next_history',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: integer('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    finishedAt: timestamp('finished_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.bookId] }), index('up_next_history_user_finished_idx').on(t.userId, t.finishedAt)],
);

export type Playlist = typeof playlists.$inferSelect;
export type NewPlaylist = typeof playlists.$inferInsert;
export type PlaylistItemRow = typeof playlistItems.$inferSelect;
