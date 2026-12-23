import { check, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, varchar } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type { ReadAlongPairSource, ReadAlongRelinkReason, ReadAlongRelinkStatus } from '@bookorbit/types';

import { users } from './auth';

/*
 * Book and file ids here are not foreign keys on purpose: a pair outlives a deleted or merged book
 * record, so the index job can move it to the book a record was merged into, or find its file again
 * by hash, as the pairs did when they were one settings row.
 */

/** One audiobook's chosen ebook for read-along. */
export const readAlongPairs = pgTable(
  'read_along_pairs',
  {
    audiobookBookId: integer('audiobook_book_id').primaryKey(),
    ebookBookId: integer('ebook_book_id').notNull(),
    ebookFileId: integer('ebook_file_id').notNull(),
    ebookFileHash: text('ebook_file_hash'),
    language: varchar('language', { length: 16 }),
    source: varchar('source', { length: 16 }).$type<ReadAlongPairSource>().notNull().default('manual'),
    pairedBy: integer('paired_by').references(() => users.id, { onDelete: 'set null' }),
    pairedAt: timestamp('paired_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('read_along_pairs_ebook_idx').on(t.ebookBookId),
    index('read_along_pairs_hash_idx').on(t.ebookFileHash),
    check('read_along_pairs_source_chk', sql`${t.source} in ('manual', 'accepted')`),
  ],
);

/** An ebook someone said is not the audiobook's work; shared by every reader. */
export const readAlongDismissals = pgTable(
  'read_along_dismissals',
  {
    audiobookBookId: integer('audiobook_book_id').notNull(),
    ebookBookId: integer('ebook_book_id').notNull(),
    dismissedBy: integer('dismissed_by').references(() => users.id, { onDelete: 'set null' }),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.audiobookBookId, t.ebookBookId] }), index('read_along_dismissals_ebook_idx').on(t.ebookBookId)],
);

/** An ebook put forward for an audiobook by something other than the matcher, such as a request import. */
export const readAlongSuggestions = pgTable(
  'read_along_suggestions',
  {
    audiobookBookId: integer('audiobook_book_id').notNull(),
    ebookBookId: integer('ebook_book_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.audiobookBookId, t.ebookBookId] }), index('read_along_suggestions_ebook_idx').on(t.ebookBookId)],
);

/** Runs of the read-along index job, one row each, shown on the Jobs page. */
export const readAlongIndexRuns = pgTable(
  'read_along_index_runs',
  {
    id: serial('id').primaryKey(),
    trigger: varchar('trigger', { length: 16 }).notNull(),
    requestedBy: integer('requested_by').references(() => users.id, { onDelete: 'set null' }),
    status: varchar('status', { length: 16 }).notNull().default('queued'),
    /** What the run did, by step: the import's counts, pairs pruned and moved. */
    report: jsonb('report').$type<Record<string, unknown>>().notNull().default({}),
    errorCode: varchar('error_code', { length: 50 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (t) => [
    index('read_along_index_runs_status_idx').on(t.status, t.createdAt),
    check('read_along_index_runs_status_chk', sql`${t.status} in ('queued', 'running', 'completed', 'failed', 'cancelled')`),
    check('read_along_index_runs_trigger_chk', sql`${t.trigger} in ('boot', 'schedule', 'manual')`),
  ],
);

/**
 * A paired ebook's file found again in another book record. The pair is not moved: a person
 * accepts the move or dismisses it. A dismissal holds for that file and that book only.
 */
export const readAlongRelinkProposals = pgTable(
  'read_along_relink_proposals',
  {
    audiobookBookId: integer('audiobook_book_id').primaryKey(),
    fromEbookBookId: integer('from_ebook_book_id').notNull(),
    fromEbookFileId: integer('from_ebook_file_id').notNull(),
    ebookFileHash: text('ebook_file_hash').notNull(),
    toEbookBookId: integer('to_ebook_book_id').notNull(),
    toEbookFileId: integer('to_ebook_file_id').notNull(),
    reason: varchar('reason', { length: 16 }).$type<ReadAlongRelinkReason>().notNull(),
    status: varchar('status', { length: 16 }).$type<ReadAlongRelinkStatus>().notNull().default('pending'),
    runId: integer('run_id').references(() => readAlongIndexRuns.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    decidedBy: integer('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (t) => [
    index('read_along_relink_proposals_to_idx').on(t.toEbookBookId),
    check('read_along_relink_proposals_reason_chk', sql`${t.reason} in ('merged', 'same_file')`),
    check('read_along_relink_proposals_status_chk', sql`${t.status} in ('pending', 'dismissed')`),
  ],
);

export type ReadAlongPairRow = typeof readAlongPairs.$inferSelect;
export type ReadAlongRelinkProposalRow = typeof readAlongRelinkProposals.$inferSelect;
export type NewReadAlongRelinkProposalRow = typeof readAlongRelinkProposals.$inferInsert;
export type NewReadAlongPairRow = typeof readAlongPairs.$inferInsert;
export type ReadAlongIndexRunRow = typeof readAlongIndexRuns.$inferSelect;
