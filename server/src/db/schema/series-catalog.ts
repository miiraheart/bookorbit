import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import type { SeriesVolumeKind, SeriesVolumeSource } from '@bookorbit/types';

import { users } from './auth';
import { books } from './books';
import { bookSeries } from './series';

/** One volume of a series, owned or not. A pinned row was fixed by a person and a refresh leaves it alone. */
export const seriesVolumes = pgTable(
  'series_volumes',
  {
    id: serial('id').primaryKey(),
    seriesId: integer('series_id')
      .notNull()
      .references(() => bookSeries.id, { onDelete: 'cascade' }),
    position: numeric('position', { precision: 8, scale: 2, mode: 'number' }),
    label: varchar('label', { length: 20 }),
    kind: varchar('kind', { length: 12 }).$type<SeriesVolumeKind>().notNull().default('main'),
    coversFrom: numeric('covers_from', { precision: 8, scale: 2, mode: 'number' }),
    coversTo: numeric('covers_to', { precision: 8, scale: 2, mode: 'number' }),
    title: varchar('title', { length: 500 }).notNull(),
    coverUrl: text('cover_url'),
    releaseDate: date('release_date', { mode: 'string' }),
    audioReleaseDate: date('audio_release_date', { mode: 'string' }),
    hardcoverBookId: integer('hardcover_book_id'),
    hardcoverSlug: varchar('hardcover_slug', { length: 255 }),
    asin: varchar('asin', { length: 20 }),
    isbn13: varchar('isbn13', { length: 13 }),
    goodreadsId: varchar('goodreads_id', { length: 50 }),
    narrators: jsonb('narrators').$type<string[]>().notNull().default([]),
    source: varchar('source', { length: 12 }).$type<SeriesVolumeSource>().notNull().default('hardcover'),
    pinned: boolean('pinned').notNull().default(false),
    hidden: boolean('hidden').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('series_volumes_series_idx').on(t.seriesId, t.position),
    uniqueIndex('series_volumes_series_hardcover_uidx')
      .on(t.seriesId, t.hardcoverBookId)
      .where(sql`${t.hardcoverBookId} is not null`),
    index('series_volumes_release_idx').on(t.releaseDate),
  ],
);

/** The library books that are a volume. `manual` links were made or confirmed by a person. */
export const seriesVolumeBooks = pgTable(
  'series_volume_books',
  {
    volumeId: integer('volume_id')
      .notNull()
      .references(() => seriesVolumes.id, { onDelete: 'cascade' }),
    bookId: integer('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    origin: varchar('origin', { length: 10 }).$type<'auto' | 'manual'>().notNull().default('auto'),
    matchedBy: varchar('matched_by', { length: 20 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.volumeId, t.bookId] }), index('series_volume_books_book_idx').on(t.bookId)],
);

/** A volume and a library book that may be the same, below the threshold for linking on its own. */
export const seriesMatchQueue = pgTable(
  'series_match_queue',
  {
    id: serial('id').primaryKey(),
    volumeId: integer('volume_id')
      .notNull()
      .references(() => seriesVolumes.id, { onDelete: 'cascade' }),
    bookId: integer('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    score: real('score').notNull(),
    reason: varchar('reason', { length: 200 }).notNull(),
    status: varchar('status', { length: 10 }).$type<'pending' | 'accepted' | 'rejected'>().notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('series_match_queue_pair_uidx').on(t.volumeId, t.bookId), index('series_match_queue_status_idx').on(t.status)],
);

/** A named order a reader saved for a series, by volume. */
export const seriesReadingOrders = pgTable(
  'series_reading_orders',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    seriesId: integer('series_id')
      .notNull()
      .references(() => bookSeries.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 80 }).notNull(),
    volumeIds: jsonb('volume_ids').$type<number[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('series_reading_orders_user_series_idx').on(t.userId, t.seriesId)],
);

/** "Follow this series?" asked once per finished book, and what she answered. */
export const seriesFollowPrompts = pgTable(
  'series_follow_prompts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    seriesId: integer('series_id')
      .notNull()
      .references(() => bookSeries.id, { onDelete: 'cascade' }),
    bookId: integer('book_id').references(() => books.id, { onDelete: 'set null' }),
    status: varchar('status', { length: 10 }).$type<'asked' | 'declined' | 'followed'>().notNull().default('asked'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('series_follow_prompts_user_series_book_uidx').on(t.userId, t.seriesId, t.bookId)],
);

/** A volume she marked read that is not in the library, so no book status can hold it. */
export const seriesVolumeReads = pgTable(
  'series_volume_reads',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    volumeId: integer('volume_id')
      .notNull()
      .references(() => seriesVolumes.id, { onDelete: 'cascade' }),
    readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.volumeId] })],
);
