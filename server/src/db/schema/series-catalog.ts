import { sql } from 'drizzle-orm';
import { check, date, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';

import { users } from './auth';
import { bookSeries } from './series';

/** A series name the provider answered with more than one real series for; a person picks. */
export type SeriesCatalogCandidate = { id: string; name: string; booksCount: number | null };

/**
 * How a local series is tied to a provider's series. One row per series and provider. A manual link
 * (a person picked it) is never replaced by the job.
 */
export const seriesCatalogLinks = pgTable(
  'series_catalog_links',
  {
    id: serial('id').primaryKey(),
    seriesId: integer('series_id')
      .notNull()
      .references(() => bookSeries.id, { onDelete: 'cascade' }),
    provider: varchar('provider', { length: 20 }).notNull(),
    providerSeriesId: varchar('provider_series_id', { length: 40 }),
    providerSlug: varchar('provider_slug', { length: 255 }),
    linkSource: varchar('link_source', { length: 10 }).notNull().default('auto'),
    linkState: varchar('link_state', { length: 20 }).notNull(),
    candidates: jsonb('candidates').$type<SeriesCatalogCandidate[]>(),
    seriesFinished: varchar('series_finished', { length: 10 }).notNull().default('unknown'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }),
    nextRefreshAt: timestamp('next_refresh_at', { withTimezone: true }),
    contentHash: varchar('content_hash', { length: 64 }),
    lastErrorCode: varchar('last_error_code', { length: 50 }),
    linkedByUserId: integer('linked_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    uniqueIndex('series_catalog_links_series_provider_uidx').on(t.seriesId, t.provider),
    index('series_catalog_links_next_refresh_idx').on(t.nextRefreshAt),
    index('series_catalog_links_state_idx').on(t.linkState, t.seriesId),
    check('series_catalog_links_provider_chk', sql`${t.provider} in ('hardcover', 'goodreads', 'manual')`),
    check('series_catalog_links_source_chk', sql`${t.linkSource} in ('auto', 'manual')`),
    check('series_catalog_links_state_chk', sql`${t.linkState} in ('linked', 'ambiguous', 'not_found', 'disabled')`),
    check('series_catalog_links_finished_chk', sql`${t.seriesFinished} in ('yes', 'no', 'unknown')`),
  ],
);

/**
 * One book of a series as a provider lists it, owned or not. Provider facts are global, like the
 * series itself; who owns, reads or requests one is worked out per reader.
 */
export const seriesCatalogEntries = pgTable(
  'series_catalog_entries',
  {
    id: serial('id').primaryKey(),
    seriesId: integer('series_id')
      .notNull()
      .references(() => bookSeries.id, { onDelete: 'cascade' }),
    provider: varchar('provider', { length: 20 }).notNull(),
    providerBookId: varchar('provider_book_id', { length: 40 }).notNull(),
    providerSlug: varchar('provider_slug', { length: 255 }),
    title: varchar('title', { length: 500 }).notNull(),
    authors: jsonb('authors').$type<string[]>().notNull().default([]),
    coverUrl: text('cover_url'),
    position: varchar('position', { length: 20 }),
    kind: varchar('kind', { length: 20 }).notNull(),
    releaseDate: date('release_date', { mode: 'string' }),
    releasePrecision: varchar('release_precision', { length: 10 }).notNull().default('none'),
    /** The language the entry is in; null for the provider's main record. */
    language: varchar('language', { length: 10 }),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
    goneAt: timestamp('gone_at', { withTimezone: true }),
    missedRuns: integer('missed_runs').notNull().default(0),
  },
  (t) => [
    uniqueIndex('series_catalog_entries_provider_book_uidx').on(t.seriesId, t.provider, t.providerBookId),
    index('series_catalog_entries_series_order_idx').on(
      t.seriesId,
      sql`(CASE WHEN ${t.position} IS NULL THEN NULL ELSE ARRAY[split_part(${t.position}, '.', 1)::numeric, CASE WHEN strpos(${t.position}, '.') = 0 THEN -1::numeric ELSE split_part(${t.position}, '.', 2)::numeric END] END)`,
      t.id,
    ),
    check('series_catalog_entries_position_format_chk', sql`${t.position} is null or ${t.position} ~ '^[0-9]+([.][0-9]+)?$'`),
    check('series_catalog_entries_kind_chk', sql`${t.kind} in ('main', 'prequel', 'novella', 'companion', 'compilation', 'edition')`),
    check('series_catalog_entries_precision_chk', sql`${t.releasePrecision} in ('day', 'month', 'year', 'none')`),
  ],
);

/** The ISBN-13s a catalogue entry is known by: they tie an owned book to it and go with a request for it. */
export const seriesCatalogEntryIsbns = pgTable(
  'series_catalog_entry_isbns',
  {
    entryId: integer('entry_id')
      .notNull()
      .references(() => seriesCatalogEntries.id, { onDelete: 'cascade' }),
    isbn13: varchar('isbn13', { length: 13 }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.entryId, t.isbn13] }), index('series_catalog_entry_isbns_isbn13_idx').on(t.isbn13)],
);

/**
 * One pass of the series catalogue job: the nightly sweep over every due series, or one series asked
 * for. A crash or a lost heartbeat is failed, never completed.
 */
export const seriesCatalogRuns = pgTable(
  'series_catalog_runs',
  {
    id: serial('id').primaryKey(),
    ownerUserId: integer('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
    scope: varchar('scope', { length: 10 }).notNull(),
    seriesId: integer('series_id').references(() => bookSeries.id, { onDelete: 'cascade' }),
    status: varchar('status', { length: 20 }).notNull().default('queued'),
    done: integer('done').notNull().default(0),
    total: integer('total').notNull().default(0),
    failedCount: integer('failed_count').notNull().default(0),
    needsYouCount: integer('needs_you_count').notNull().default(0),
    /** Provider calls this run made, so the sweep keeps to its share of the day's allowance. */
    calls: integer('calls').notNull().default(0),
    errorCode: varchar('error_code', { length: 50 }),
    pausedUntil: timestamp('paused_until', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (t) => [
    // One waiting run per scope and series: asking again while one waits joins it.
    uniqueIndex('series_catalog_runs_one_queued_uidx')
      .on(t.scope, sql`coalesce(${t.seriesId}, 0)`)
      .where(sql`${t.status} = 'queued'`),
    index('series_catalog_runs_status_created_idx').on(t.status, t.createdAt),
    index('series_catalog_runs_owner_created_idx').on(t.ownerUserId, t.createdAt),
    index('series_catalog_runs_finished_idx').on(sql`${t.finishedAt} desc`, sql`${t.id} desc`),
    check('series_catalog_runs_scope_chk', sql`${t.scope} in ('sweep', 'series')`),
    check('series_catalog_runs_status_chk', sql`${t.status} in ('queued', 'running', 'paused', 'completed', 'failed', 'cancelled')`),
  ],
);

export type SeriesCatalogLinkRow = typeof seriesCatalogLinks.$inferSelect;
export type SeriesCatalogEntryRow = typeof seriesCatalogEntries.$inferSelect;
export type SeriesCatalogRunRow = typeof seriesCatalogRuns.$inferSelect;
