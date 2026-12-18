import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

import { users } from './auth';

/**
 * A French word list (Lexique 3.83) the owner supplied, imported once per distinct file. The file and
 * anything built from it never go in the repository or the image (CC BY-SA 4.0): only her database holds it.
 */
export const lexicons = pgTable('lexicons', {
  id: serial('id').primaryKey(),
  language: varchar('language', { length: 8 }).notNull(),
  name: varchar('name', { length: 100 }).notNull(),
  sha256: varchar('sha256', { length: 64 }).notNull().unique(),
  formCount: integer('form_count').notNull(),
  lemmaCount: integer('lemma_count').notNull(),
  importedAt: timestamp('imported_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Each lowercased word form and the lemma it counts as. */
export const lexiconForms = pgTable(
  'lexicon_forms',
  {
    lexiconId: integer('lexicon_id')
      .notNull()
      .references(() => lexicons.id, { onDelete: 'cascade' }),
    form: text('form').notNull(),
    lemma: text('lemma').notNull(),
  },
  (t) => [primaryKey({ columns: [t.lexiconId, t.form] })],
);

/**
 * Each lemma's frequency and its rank, 1 for the most frequent. The rank is fixed at import, ties in the
 * file's order, and never recomputed by a database sort: Postgres does not keep ties in order.
 */
export const lexiconLemmas = pgTable(
  'lexicon_lemmas',
  {
    lexiconId: integer('lexicon_id')
      .notNull()
      .references(() => lexicons.id, { onDelete: 'cascade' }),
    lemma: text('lemma').notNull(),
    rank: integer('rank').notNull(),
    freq: doublePrecision('freq').notNull(),
  },
  (t) => [primaryKey({ columns: [t.lexiconId, t.lemma] }), uniqueIndex('lexicon_lemmas_rank_uidx').on(t.lexiconId, t.rank)],
);

export const BOOK_LEVEL_RUN_STATUSES = ['queued', 'running', 'needs-you', 'completed', 'failed', 'cancelled'] as const;
export type BookLevelRunStatus = (typeof BOOK_LEVEL_RUN_STATUSES)[number];
export const BOOK_LEVEL_RUN_TRIGGERS = ['manual', 'retry'] as const;
export type BookLevelRunTrigger = (typeof BOOK_LEVEL_RUN_TRIGGERS)[number];
export const BOOK_LEVEL_RUN_PHASES = ['lexicon'] as const;
export type BookLevelRunPhase = (typeof BOOK_LEVEL_RUN_PHASES)[number];

/** Server work, so a run has no owner: `requested_by_user_id` only names who asked. */
export const bookLevelRuns = pgTable(
  'book_level_runs',
  {
    id: serial('id').primaryKey(),
    trigger: varchar('trigger', { length: 10 }).$type<BookLevelRunTrigger>().notNull(),
    status: varchar('status', { length: 20 }).$type<BookLevelRunStatus>().notNull().default('queued'),
    phase: varchar('phase', { length: 20 }).$type<BookLevelRunPhase>(),
    requestedByUserId: integer('requested_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    retryOfRunId: integer('retry_of_run_id'),
    /** The word list the run ended with; set null if that list is ever removed. */
    lexiconId: integer('lexicon_id').references(() => lexicons.id, { onDelete: 'set null' }),
    /** True when this run imported a new word list, false when the file was one already imported. */
    lexiconImported: boolean('lexicon_imported'),
    errorCode: varchar('error_code', { length: 50 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (t) => [
    index('book_level_runs_status_created_idx').on(t.status, t.createdAt),
    index('book_level_runs_finished_idx').on(sql`${t.finishedAt} desc`, sql`${t.id} desc`),
    // One run waits and one runs (or waits on the owner) at a time, whatever the number of server instances.
    uniqueIndex('book_level_runs_one_queued_uidx')
      .on(sql`(true)`)
      .where(sql`${t.status} = 'queued'`),
    uniqueIndex('book_level_runs_one_active_uidx')
      .on(sql`(true)`)
      .where(sql`${t.status} in ('running', 'needs-you')`),
    check('book_level_runs_status_chk', sql`${t.status} in ('queued', 'running', 'needs-you', 'completed', 'failed', 'cancelled')`),
    check('book_level_runs_trigger_chk', sql`${t.trigger} in ('manual', 'retry')`),
    check('book_level_runs_phase_chk', sql`${t.phase} is null or ${t.phase} in ('lexicon')`),
  ],
);

export type Lexicon = typeof lexicons.$inferSelect;
export type BookLevelRun = typeof bookLevelRuns.$inferSelect;
