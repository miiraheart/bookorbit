import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import type { WordsUpkeepStatus, WordsUpkeepTask, WordsUpkeepTrigger } from '@bookorbit/types';

import { users } from './auth';
import { bookFiles, books } from './books';
import { annotations } from './reader';

/** A word a reader saved, once per lemma and language. */
export const words = pgTable(
  'words',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    language: varchar('language', { length: 8 }).notNull().default('fr'),
    lemma: varchar('lemma', { length: 120 }).notNull(),
    pos: varchar('pos', { length: 32 }),
    status: varchar('status', { length: 12 }).notNull().default('new'),
    translations: jsonb('translations').$type<string[]>().notNull().default([]),
    notes: text('notes'),
    definition: text('definition'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    uniqueIndex('words_user_language_lemma_idx').on(t.userId, t.language, t.lemma),
    check('words_status_check', sql`${t.status} in ('new', 'learning', 'known')`),
  ],
);

/** A lesson: words saved between start and stop are grouped for the teacher. */
export const wordSessions = pgTable(
  'word_sessions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 120 }).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [
    index('word_sessions_user_idx').on(t.userId, t.startedAt),
    uniqueIndex('word_sessions_one_open_idx')
      .on(t.userId)
      .where(sql`${t.endedAt} is null`),
  ],
);

/** Where a saved word was met: the sentence, its place in the book and the highlight drawn on it. */
export const wordOccurrences = pgTable(
  'word_occurrences',
  {
    id: serial('id').primaryKey(),
    wordId: integer('word_id')
      .notNull()
      .references(() => words.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: integer('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    bookFileId: integer('book_file_id').references(() => bookFiles.id, { onDelete: 'set null' }),
    surface: varchar('surface', { length: 120 }).notNull(),
    sentence: text('sentence').notNull(),
    cfi: text('cfi'),
    chapterTitle: varchar('chapter_title', { length: 500 }),
    fragment: varchar('fragment', { length: 1000 }),
    sessionId: integer('session_id').references(() => wordSessions.id, { onDelete: 'set null' }),
    annotationId: integer('annotation_id').references(() => annotations.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('word_occurrences_word_idx').on(t.wordId),
    index('word_occurrences_user_book_idx').on(t.userId, t.bookId),
    index('word_occurrences_session_idx').on(t.sessionId),
    index('word_occurrences_book_file_idx').on(t.bookFileId),
    index('word_occurrences_annotation_idx').on(t.annotationId),
  ],
);

/**
 * Lookups and answers shared by everyone: Reverso translations keyed by word, sentence and
 * direction, conjugations by infinitive, and AI answers by lemma and sentence. Nothing about who
 * asked is stored. `keep` marks entries a saved word relies on, which are never swept.
 */
export const wordLookupCache = pgTable(
  'word_lookup_cache',
  {
    id: serial('id').primaryKey(),
    kind: varchar('kind', { length: 16 }).notNull(),
    keyHash: varchar('key_hash', { length: 64 }).notNull(),
    payload: jsonb('payload').notNull(),
    keep: boolean('keep').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('word_lookup_cache_key_idx').on(t.kind, t.keyHash), index('word_lookup_cache_used_idx').on(t.keep, t.lastUsedAt)],
);

/**
 * The Words module's daily upkeep, one row per run of a task, for the Jobs page. Ownerless: it
 * serves every reader. At most one run of each task at a time.
 */
export const wordsUpkeepRuns = pgTable(
  'words_upkeep_runs',
  {
    id: serial('id').primaryKey(),
    task: varchar('task', { length: 20 }).$type<WordsUpkeepTask>().notNull(),
    trigger: varchar('trigger', { length: 16 }).$type<WordsUpkeepTrigger>().notNull(),
    status: varchar('status', { length: 16 }).$type<WordsUpkeepStatus>().notNull().default('running'),
    errorCode: varchar('error_code', { length: 50 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (t) => [
    index('words_upkeep_runs_status_idx').on(t.status, t.createdAt),
    index('words_upkeep_runs_finished_idx').on(t.finishedAt),
    uniqueIndex('words_upkeep_runs_one_running_idx')
      .on(t.task)
      .where(sql`${t.status} = 'running'`),
  ],
);

/** What was last sent to the reader's Anki for a word, so an unchanged note is not sent again. */
export const wordAnkiSync = pgTable('word_anki_sync', {
  wordId: integer('word_id')
    .primaryKey()
    .references(() => words.id, { onDelete: 'cascade' }),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  ankiNoteId: bigint('anki_note_id', { mode: 'number' }),
  pushedHash: varchar('pushed_hash', { length: 64 }).notNull(),
  pushedAt: timestamp('pushed_at', { withTimezone: true }).defaultNow().notNull(),
});

export type WordRow = typeof words.$inferSelect;
export type WordOccurrenceRow = typeof wordOccurrences.$inferSelect;
export type WordSessionRow = typeof wordSessions.$inferSelect;
export type WordsUpkeepRunRow = typeof wordsUpkeepRuns.$inferSelect;
