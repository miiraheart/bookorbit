import { sql } from 'drizzle-orm';
import { boolean, date, index, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import type { BookRequestMediaKind, WatchKind, WatchScope, WatchTrackState } from '@bookorbit/types';

import { users } from './auth';
import { books } from './books';
import { bookRequests } from './book-requests';
import { bookSeries } from './series';
import { seriesVolumes } from './series-catalog';

/**
 * Something the reader follows: one book, every book of an author, or every volume of a series.
 * A series or author follow makes a book watch for each new or missing book it finds.
 */
export const watches = pgTable(
  'watches',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 10 }).$type<WatchKind>().notNull(),
    /** The follow a book watch was made by, for a series or author follow. */
    parentId: integer('parent_id'),
    seriesId: integer('series_id').references(() => bookSeries.id, { onDelete: 'cascade' }),
    volumeId: integer('volume_id').references(() => seriesVolumes.id, { onDelete: 'cascade' }),
    authorName: varchar('author_name', { length: 500 }),
    hardcoverAuthorId: integer('hardcover_author_id'),
    /** An author follow: the author's Hardcover slug, the key their books are read by. */
    authorSlug: varchar('author_slug', { length: 200 }),
    /** A book watch for a work outside any followed series: who it is on Hardcover, and its dates. */
    hardcoverBookId: integer('hardcover_book_id'),
    hardcoverSlug: varchar('hardcover_slug', { length: 200 }),
    isbn13: varchar('isbn13', { length: 13 }),
    releaseDate: date('release_date', { mode: 'string' }),
    audioReleaseDate: date('audio_release_date', { mode: 'string' }),
    title: varchar('title', { length: 500 }).notNull(),
    formats: jsonb('formats').$type<BookRequestMediaKind[]>().notNull().default(['ebook']),
    scope: varchar('scope', { length: 10 }).$type<WatchScope>().notNull().default('alerts'),
    /** A series follow: also every missing volume, not only the ones still to come. */
    includeMissing: boolean('include_missing').notNull().default(false),
    /** Tell her about a release below the wish. */
    alertBelowWish: boolean('alert_below_wish').notNull().default(false),
    /** A follow's satisfied-at tier per format, given to every book watch it makes. */
    cutoffTiers: jsonb('cutoff_tiers').$type<Partial<Record<BookRequestMediaKind, number | null>>>().notNull().default({}),
    language: varchar('language', { length: 10 }),
    /** After this many days from release without the wish, the next tier down is accepted too. Null: never. */
    patienceDays: integer('patience_days'),
    stoppedAt: timestamp('stopped_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('watches_user_idx').on(t.userId, t.kind),
    index('watches_parent_idx').on(t.parentId),
    uniqueIndex('watches_user_series_uidx')
      .on(t.userId, t.seriesId)
      .where(sql`${t.kind} = 'series' and ${t.stoppedAt} is null`),
    uniqueIndex('watches_user_author_uidx')
      .on(t.userId, t.hardcoverAuthorId)
      .where(sql`${t.kind} = 'author' and ${t.stoppedAt} is null`),
    uniqueIndex('watches_user_hc_book_uidx')
      .on(t.userId, t.hardcoverBookId)
      .where(sql`${t.kind} = 'book' and ${t.hardcoverBookId} is not null and ${t.stoppedAt} is null`),
    uniqueIndex('watches_user_volume_uidx')
      .on(t.userId, t.volumeId)
      .where(sql`${t.kind} = 'book' and ${t.volumeId} is not null and ${t.stoppedAt} is null`),
  ],
);

/** One format of a watched book, with its own state and its own alerts. */
export const watchTracks = pgTable(
  'watch_tracks',
  {
    id: serial('id').primaryKey(),
    watchId: integer('watch_id')
      .notNull()
      .references(() => watches.id, { onDelete: 'cascade' }),
    mediaKind: varchar('media_kind', { length: 10 }).$type<BookRequestMediaKind>().notNull(),
    state: varchar('state', { length: 20 }).$type<WatchTrackState>().notNull().default('announced'),
    /** The best tier that satisfies; 0 is the first tier of the release profile, null any tier. */
    cutoffTier: integer('cutoff_tier'),
    releaseDate: date('release_date', { mode: 'string' }),
    lastSearchedAt: timestamp('last_searched_at', { withTimezone: true }),
    nextSearchAt: timestamp('next_search_at', { withTimezone: true }),
    requestId: integer('request_id').references(() => bookRequests.id, { onDelete: 'set null' }),
    satisfiedBookId: integer('satisfied_book_id').references(() => books.id, { onDelete: 'set null' }),
    /** The copy on the shelf a better edition is looked for, while the track is `owned_below`. */
    upgradeFromBookId: integer('upgrade_from_book_id').references(() => books.id, { onDelete: 'set null' }),
    /** How many times patience has moved the cutoff down a tier. */
    patienceSteps: integer('patience_steps').notNull().default(0),
    pausedUntil: timestamp('paused_until', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('watch_tracks_watch_kind_uidx').on(t.watchId, t.mediaKind), index('watch_tracks_next_search_idx').on(t.state, t.nextSearchAt)],
);

/** A release seen for a track, so each one alerts once. */
export const watchSeenReleases = pgTable(
  'watch_seen_releases',
  {
    id: serial('id').primaryKey(),
    trackId: integer('track_id')
      .notNull()
      .references(() => watchTracks.id, { onDelete: 'cascade' }),
    releaseKey: varchar('release_key', { length: 300 }).notNull(),
    title: text('title').notNull(),
    tier: integer('tier'),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('watch_seen_releases_track_key_uidx').on(t.trackId, t.releaseKey)],
);

/**
 * What happened to a watch, and the ledger that makes each alert fire once: an event with a
 * `dedupe_key` already present is never written, so never sent, again.
 */
export const watchEvents = pgTable(
  'watch_events',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    watchId: integer('watch_id').references(() => watches.id, { onDelete: 'cascade' }),
    trackId: integer('track_id').references(() => watchTracks.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 30 }).notNull(),
    dedupeKey: varchar('dedupe_key', { length: 300 }).notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('watch_events_dedupe_uidx').on(t.dedupeKey), index('watch_events_watch_idx').on(t.watchId, t.createdAt)],
);

/**
 * A better edition that landed beside the copy it replaces. The old copy stays until the reader
 * says to remove it or to keep both.
 */
export const watchUpgrades = pgTable(
  'watch_upgrades',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    trackId: integer('track_id').references(() => watchTracks.id, { onDelete: 'set null' }),
    oldBookId: integer('old_book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    newBookId: integer('new_book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    status: varchar('status', { length: 10 }).$type<'pending' | 'removed' | 'kept'>().notNull().default('pending'),
    moved: jsonb('moved').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
  },
  (t) => [index('watch_upgrades_user_status_idx').on(t.userId, t.status), uniqueIndex('watch_upgrades_old_new_uidx').on(t.oldBookId, t.newBookId)],
);
