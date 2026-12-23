import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, jsonb, pgTable, real, serial, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import type { DiscoverAwardRole, DiscoverGenreTab, DiscoverLanguage, DiscoverShelf, DiscoverStopCode, DiscoverStoppable } from '@bookorbit/types';

import { users } from './auth';

/** One outside book shown on the Discover page, shared by every feed that lists it. Ownership is never stored: it depends on the viewer. */
export const discoverItems = pgTable(
  'discover_items',
  {
    id: serial('id').primaryKey(),
    source: varchar('source', { length: 20 }).notNull(),
    sourceId: varchar('source_id', { length: 64 }).notNull(),
    title: text('title').notNull(),
    authors: jsonb('authors').$type<string[]>().notNull().default([]),
    coverUrl: text('cover_url'),
    description: text('description'),
    avgRating: real('avg_rating'),
    ratingsCount: integer('ratings_count'),
    publishedYear: integer('published_year'),
    language: varchar('language', { length: 10 }),
    languages: jsonb('languages').$type<DiscoverLanguage[]>().notNull().default([]),
    genreTabs: jsonb('genre_tabs').$type<DiscoverGenreTab[]>().notNull().default([]),
    /** The French edition, when one is known: shown with the Français filter and used for French requests. */
    frTitle: text('fr_title'),
    frCoverUrl: text('fr_cover_url'),
    frIsbn13: varchar('fr_isbn13', { length: 13 }),
    /** When the French edition was last looked for, found or not. */
    frCheckedAt: timestamp('fr_checked_at', { withTimezone: true }),
    /** The language of the edition Goodreads lists, from its book page (lower case, e.g. `french`); empty when the page names none. */
    editionLanguage: varchar('edition_language', { length: 32 }),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('discover_items_source_source_id_idx').on(t.source, t.sourceId)],
);

/** One appearance of an item in a feed, per tab the feed belongs to. A feed's rows are replaced together. */
export const discoverEntries = pgTable(
  'discover_entries',
  {
    id: serial('id').primaryKey(),
    feedKey: varchar('feed_key', { length: 80 }).notNull(),
    shelf: varchar('shelf', { length: 16 }).$type<DiscoverShelf>().notNull(),
    tab: varchar('tab', { length: 40 }).notNull(),
    itemId: integer('item_id')
      .notNull()
      .references(() => discoverItems.id, { onDelete: 'cascade' }),
    rank: integer('rank').notNull(),
    awardName: varchar('award_name', { length: 120 }),
    awardYear: integer('award_year'),
    awardRole: varchar('award_role', { length: 10 }).$type<DiscoverAwardRole>(),
    votes: integer('votes'),
  },
  (t) => [
    index('discover_entries_tab_shelf_rank_idx').on(t.tab, t.shelf, t.rank),
    index('discover_entries_feed_key_idx').on(t.feedKey),
    index('discover_entries_item_id_idx').on(t.itemId),
  ],
);

/** How each feed's last refresh went. A failed refresh keeps the feed's previous rows. */
export const discoverFeeds = pgTable('discover_feeds', {
  feedKey: varchar('feed_key', { length: 80 }).primaryKey(),
  lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
  lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
  lastError: text('last_error'),
  itemCount: integer('item_count').notNull().default(0),
});

/** Each night's ranking of a chart feed, kept a year, for the month and year standings and the movement arrows. One per feed, date and book. */
export const discoverChartSnapshots = pgTable(
  'discover_chart_snapshots',
  {
    id: serial('id').primaryKey(),
    feedKey: varchar('feed_key', { length: 80 }).notNull(),
    chartDate: date('chart_date', { mode: 'string' }).notNull(),
    itemId: integer('item_id')
      .notNull()
      .references(() => discoverItems.id, { onDelete: 'cascade' }),
    rank: integer('rank').notNull(),
  },
  (t) => [
    uniqueIndex('discover_chart_snapshots_feed_date_item_idx').on(t.feedKey, t.chartDate, t.itemId),
    index('discover_chart_snapshots_item_id_idx').on(t.itemId),
  ],
);

/** A public Goodreads list seen in a genre's list catalogue. Its books are the entries of feed `gr:list:<id>`. */
export const discoverLists = pgTable('discover_lists', {
  id: varchar('id', { length: 20 }).primaryKey(),
  path: varchar('path', { length: 200 }).notNull(),
  title: text('title').notNull(),
  bookCount: integer('book_count'),
  voters: integer('voters'),
  covers: jsonb('covers').$type<string[]>().notNull().default([]),
  /** The list's place in each genre catalogue it was last seen in. */
  tagRanks: jsonb('tag_ranks').$type<Partial<Record<DiscoverGenreTab, number>>>().notNull().default({}),
  catalogueSeenAt: timestamp('catalogue_seen_at', { withTimezone: true }).notNull().defaultNow(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }),
  pages: integer('pages').notNull().default(0),
  hasMore: boolean('has_more').notNull().default(false),
});

/** Book details read through the metadata lookup for the in-app sheet, kept 30 days. Only successful reads are stored. */
export const discoverBookDetails = pgTable('discover_book_details', {
  sourceId: varchar('source_id', { length: 64 }).primaryKey(),
  candidate: jsonb('candidate').notNull(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A prize winner read by title and author (from Wikipedia), matched once to a Goodreads book. A null
 * Goodreads id means no match was found; it is looked for again after a while.
 */
export const discoverTitleMatches = pgTable('discover_title_matches', {
  key: varchar('key', { length: 300 }).primaryKey(),
  goodreadsId: varchar('goodreads_id', { length: 64 }),
  /** The Goodreads work the matched edition belongs to, when the answer gave it. */
  workId: varchar('work_id', { length: 32 }),
  checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
});

/** What a French source said about one of its books (a nooSFere book page), read once and kept. */
export const discoverSourceCache = pgTable('discover_source_cache', {
  key: varchar('key', { length: 300 }).primaryKey(),
  data: jsonb('data').notNull(),
  checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
});

export type DiscoverRefreshRunKind = 'nightly' | 'full' | 'slow';
export type DiscoverRefreshRunStatus = 'running' | 'completed' | 'failed';

/**
 * One Discover refresh, kept so the Jobs page can show it running, finished or stopped, after a restart too. A pass
 * a site stopped (a bot challenge, a lasting throttle, the request cap) ends failed with that code; a crash ends
 * failed `crashed`; a run left running by a restart, or whose end was never written, is failed `interrupted` by a sweep.
 */
export const discoverRefreshRuns = pgTable(
  'discover_refresh_runs',
  {
    id: serial('id').primaryKey(),
    kind: varchar('kind', { length: 10 }).$type<DiscoverRefreshRunKind>().notNull(),
    /** The admin who started it; null for the nightly and slow schedules, and once that admin is deleted. */
    requestedBy: integer('requested_by').references(() => users.id, { onDelete: 'set null' }),
    /** Started by a schedule, not an admin. Kept apart from `requestedBy`, which a deleted admin also leaves null. */
    scheduled: boolean('scheduled').notNull().default(false),
    status: varchar('status', { length: 10 }).$type<DiscoverRefreshRunStatus>().notNull().default('running'),
    requests: integer('requests').notNull().default(0),
    feedsOk: integer('feeds_ok').notNull().default(0),
    feedsFailed: integer('feeds_failed').notNull().default(0),
    errorCode: varchar('error_code', { length: 30 }),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (t) => [
    index('discover_refresh_runs_status_started_idx').on(t.status, t.startedAt),
    index('discover_refresh_runs_finished_idx').on(sql`${t.finishedAt} desc`, sql`${t.id} desc`),
    index('discover_refresh_runs_requested_by_idx').on(t.requestedBy),
    check('discover_refresh_runs_kind_chk', sql`${t.kind} in ('nightly', 'full', 'slow')`),
    check('discover_refresh_runs_status_chk', sql`${t.status} in ('running', 'completed', 'failed')`),
  ],
);

export type DiscoverRefreshRun = typeof discoverRefreshRuns.$inferSelect;

/**
 * A source (or the book checks) a site stopped with a bot check or lasting refusals: not asked again until `until`.
 * One row per stop, kept after it ends, so the Jobs page shows the ones still running and each names the pass that
 * met it. `detail` is the site's own message, for logs only; the page words `code`.
 */
export const discoverSourceStops = pgTable(
  'discover_source_stops',
  {
    id: serial('id').primaryKey(),
    source: varchar('source', { length: 30 }).$type<DiscoverStoppable>().notNull(),
    code: varchar('code', { length: 20 }).$type<DiscoverStopCode>().notNull(),
    detail: text('detail'),
    stoppedAt: timestamp('stopped_at', { withTimezone: true }).notNull().defaultNow(),
    until: timestamp('until', { withTimezone: true }).notNull(),
    runId: integer('run_id').references(() => discoverRefreshRuns.id, { onDelete: 'set null' }),
  },
  (t) => [
    index('discover_source_stops_source_until_idx').on(t.source, t.until),
    index('discover_source_stops_run_idx').on(t.runId),
    check('discover_source_stops_code_chk', sql`${t.code} in ('challenge', 'throttled')`),
  ],
);

export type DiscoverSourceStop = typeof discoverSourceStops.$inferSelect;
