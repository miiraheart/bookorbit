import { sql } from 'drizzle-orm';
import {
  bigint,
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
import { bookFiles, books } from './books';

/**
 * A French word list (Lexique 3.83) the owner supplied, imported from the file by an import run. The file and
 * anything built from it never go in the repository or the image (CC BY-SA 4.0): only her database holds it.
 */
export const lexicons = pgTable('lexicons', {
  id: serial('id').primaryKey(),
  /** One list per language: an import of a new file replaces it, and every measure then reads the new one. */
  language: varchar('language', { length: 8 }).notNull().unique(),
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
/** An import reads the word list file into the tables; a measure reads only the tables, never the file. */
export const BOOK_LEVEL_RUN_KINDS = ['import', 'measure'] as const;
export type BookLevelRunKind = (typeof BOOK_LEVEL_RUN_KINDS)[number];
export const BOOK_LEVEL_RUN_TRIGGERS = ['manual', 'retry'] as const;
export type BookLevelRunTrigger = (typeof BOOK_LEVEL_RUN_TRIGGERS)[number];
export const BOOK_LEVEL_RUN_PHASES = ['lexicon', 'measuring'] as const;
export type BookLevelRunPhase = (typeof BOOK_LEVEL_RUN_PHASES)[number];

/** Server work, so a run has no owner: `requested_by_user_id` only names who asked. */
export const bookLevelRuns = pgTable(
  'book_level_runs',
  {
    id: serial('id').primaryKey(),
    kind: varchar('kind', { length: 10 }).$type<BookLevelRunKind>().notNull(),
    trigger: varchar('trigger', { length: 10 }).$type<BookLevelRunTrigger>().notNull(),
    status: varchar('status', { length: 20 }).$type<BookLevelRunStatus>().notNull().default('queued'),
    phase: varchar('phase', { length: 20 }).$type<BookLevelRunPhase>(),
    requestedByUserId: integer('requested_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    retryOfRunId: integer('retry_of_run_id'),
    /** The word list the run imported or measured with; set null if that list is ever removed. */
    lexiconId: integer('lexicon_id').references(() => lexicons.id, { onDelete: 'set null' }),
    /** Rows an import stored: 0 for a file already imported, null for a measure. */
    formsImported: integer('forms_imported'),
    lemmasImported: integer('lemmas_imported'),
    errorCode: varchar('error_code', { length: 50 }),
    /** Books whose preferred file needed measuring when the measuring began, and how each one ended. */
    totalBooks: integer('total_books').notNull().default(0),
    processedBooks: integer('processed_books').notNull().default(0),
    measuredBooks: integer('measured_books').notNull().default(0),
    skippedBooks: integer('skipped_books').notNull().default(0),
    failedBooks: integer('failed_books').notNull().default(0),
    /** Set by a cancel while running: the run stops before the next book. */
    cancelRequestedAt: timestamp('cancel_requested_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (t) => [
    index('book_level_runs_status_created_idx').on(t.status, t.createdAt),
    index('book_level_runs_finished_idx').on(sql`${t.finishedAt} desc`, sql`${t.id} desc`),
    // Whatever the number of server instances: one run of each kind waits (queued or on the owner), and one
    // run of either kind runs, so a measure never reads a list an import is replacing.
    uniqueIndex('book_level_runs_one_waiting_uidx')
      .on(t.kind)
      .where(sql`${t.status} in ('queued', 'needs-you')`),
    uniqueIndex('book_level_runs_one_running_uidx')
      .on(sql`(true)`)
      .where(sql`${t.status} = 'running'`),
    check('book_level_runs_status_chk', sql`${t.status} in ('queued', 'running', 'needs-you', 'completed', 'failed', 'cancelled')`),
    check('book_level_runs_kind_chk', sql`${t.kind} in ('import', 'measure')`),
    check('book_level_runs_trigger_chk', sql`${t.trigger} in ('manual', 'retry')`),
    check('book_level_runs_phase_chk', sql`${t.phase} is null or ${t.phase} in ('lexicon', 'measuring')`),
  ],
);

export const BOOK_LEVEL_OUTCOMES = ['measured', 'too-little-text', 'not-french', 'unreadable', 'sections-failed'] as const;
export type BookLevelOutcome = (typeof BOOK_LEVEL_OUTCOMES)[number];

/**
 * The last measure of a book's file, whatever it came to: a file is measured again only when its size, its
 * time, its language, the measurer or the word list changed. Numbers are kept unrounded, as measured.
 */
export const bookLevelMeasures = pgTable(
  'book_level_measures',
  {
    bookFileId: integer('book_file_id')
      .primaryKey()
      .references(() => bookFiles.id, { onDelete: 'cascade' }),
    bookId: integer('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    outcome: varchar('outcome', { length: 20 }).$type<BookLevelOutcome>().notNull(),
    fileSize: bigint('file_size', { mode: 'number' }),
    fileMtime: timestamp('file_mtime', { withTimezone: true }),
    /** The language the file was taken to be in, from its text or its book's metadata; null when unknown. */
    language: varchar('language', { length: 16 }),
    measurerVersion: integer('measurer_version').notNull(),
    lexiconId: integer('lexicon_id').references(() => lexicons.id, { onDelete: 'set null' }),
    words: integer('words'),
    lemmas: integer('lemmas'),
    n95: integer('n95'),
    n98: integer('n98'),
    cov8k: doublePrecision('cov8k'),
    unknownPerPage: doublePrecision('unknown_per_page'),
    sentenceMean: doublePrecision('sentence_mean'),
    pages: doublePrecision('pages'),
    cefr: varchar('cefr', { length: 4 }),
    measuredAt: timestamp('measured_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('book_level_measures_book_idx').on(t.bookId),
    check('book_level_measures_outcome_chk', sql`${t.outcome} in ('measured', 'too-little-text', 'not-french', 'unreadable', 'sections-failed')`),
  ],
);

export type BookLevelMeasure = typeof bookLevelMeasures.$inferSelect;
export type Lexicon = typeof lexicons.$inferSelect;
export type BookLevelRun = typeof bookLevelRuns.$inferSelect;
