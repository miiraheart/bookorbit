import { index, integer, jsonb, pgTable, serial, text, timestamp, varchar } from 'drizzle-orm/pg-core';
import type {
  BookCompletionState,
  BulkBatchStatus,
  BulkItemStatus,
  BulkRequestAction,
  BulkRequestHalfResult,
  BulkRequestItemPayload,
  BulkSkipReason,
} from '@bookorbit/types';

import { users } from './auth';
import { bookRequests } from './book-requests';
import { books } from './books';

/** One bulk submission. Its items are worked through one at a time, oldest batch first. */
export const bookRequestBulkBatches = pgTable(
  'book_request_bulk_batches',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    action: varchar('action', { length: 16 }).$type<BulkRequestAction>().notNull(),
    stoppedReason: varchar('stopped_reason', { length: 32 }).$type<BulkSkipReason>(),
    status: varchar('status', { length: 16 }).$type<BulkBatchStatus>().notNull().default('queued'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('book_request_bulk_batches_user_idx').on(t.userId), index('book_request_bulk_batches_status_idx').on(t.status, t.createdAt)],
);

export const bookRequestBulkItems = pgTable(
  'book_request_bulk_items',
  {
    id: serial('id').primaryKey(),
    batchId: integer('batch_id')
      .notNull()
      .references(() => bookRequestBulkBatches.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    payload: jsonb('payload').$type<BulkRequestItemPayload>().notNull(),
    status: varchar('status', { length: 16 }).$type<BulkItemStatus>().notNull().default('queued'),
    halves: jsonb('halves').$type<BulkRequestHalfResult[]>().notNull().default([]),
    completionId: integer('completion_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('book_request_bulk_items_batch_idx').on(t.batchId, t.position), index('book_request_bulk_items_status_idx').on(t.status)],
);

/** One book asked for complete: both editions, linked, paired, made into a read-along. */
export const bookCompletions = pgTable(
  'book_completions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 500 }).notNull(),
    ebookRequestId: integer('ebook_request_id').references(() => bookRequests.id, { onDelete: 'set null' }),
    audiobookRequestId: integer('audiobook_request_id').references(() => bookRequests.id, { onDelete: 'set null' }),
    ebookBookId: integer('ebook_book_id').references(() => books.id, { onDelete: 'set null' }),
    audiobookBookId: integer('audiobook_book_id').references(() => books.id, { onDelete: 'set null' }),
    state: varchar('state', { length: 16 }).$type<BookCompletionState>().notNull().default('waiting'),
    reason: text('reason'),
    readAlongJobId: varchar('read_along_job_id', { length: 64 }),
    bothLandedAt: timestamp('both_landed_at', { withTimezone: true }),
    /** Set when a person dismissed a stopped one from the Jobs area's Failed list. */
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('book_completions_user_idx').on(t.userId),
    index('book_completions_state_idx').on(t.state),
    index('book_completions_ebook_request_idx').on(t.ebookRequestId),
    index('book_completions_audiobook_request_idx').on(t.audiobookRequestId),
  ],
);
