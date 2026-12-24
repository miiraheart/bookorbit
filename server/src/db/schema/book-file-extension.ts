import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, numeric, pgTable, serial, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import type { BookFileContentProblem, BookFileExtensionItemCode, BookFileExtensionRenameStatus } from '@bookorbit/types';

import { users } from './auth';
import { bookFiles, books } from './books';
import { bulkRuns } from './bulk-runs';
import { libraries } from './libraries';

/**
 * The manifest of files renamed to the extension they really have. A row is written before its
 * file is touched and kept after, so every rename can be undone and a crash mid-rename is settled
 * at boot from what is on disk. The app never deletes these rows.
 */
export const bookFileExtensionRenames = pgTable(
  'book_file_extension_renames',
  {
    id: serial('id').primaryKey(),
    // One confirmed batch; it outlives its runs, which Jobs deletes once they are old.
    batchId: uuid('batch_id').notNull(),
    runId: uuid('run_id').references(() => bulkRuns.id, { onDelete: 'set null' }),
    undoRunId: uuid('undo_run_id').references(() => bulkRuns.id, { onDelete: 'set null' }),
    bookFileId: integer('book_file_id').references(() => bookFiles.id, { onDelete: 'set null' }),
    bookId: integer('book_id').references(() => books.id, { onDelete: 'set null' }),
    libraryId: integer('library_id').references(() => libraries.id, { onDelete: 'set null' }),
    requestedBy: integer('requested_by').references(() => users.id, { onDelete: 'set null' }),
    oldAbsolutePath: varchar('old_absolute_path', { length: 4096 }).notNull(),
    newAbsolutePath: varchar('new_absolute_path', { length: 4096 }).notNull(),
    oldRelPath: varchar('old_rel_path', { length: 4096 }).notNull(),
    newRelPath: varchar('new_rel_path', { length: 4096 }).notNull(),
    oldFormat: varchar('old_format', { length: 20 }).notNull(),
    newFormat: varchar('new_format', { length: 20 }).notNull(),
    oldContentProblem: varchar('old_content_problem', { length: 20 }).$type<BookFileContentProblem>(),
    // The book's folder path when it is the file itself (a single-file book), so it moves with the file.
    oldBookFolderPath: varchar('old_book_folder_path', { length: 4096 }),
    newBookFolderPath: varchar('new_book_folder_path', { length: 4096 }),
    ino: numeric('ino', { precision: 20, scale: 0, mode: 'bigint' }),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    mtime: timestamp('mtime', { withTimezone: true }),
    status: varchar('status', { length: 20 }).$type<BookFileExtensionRenameStatus>().notNull().default('planned'),
    code: varchar('code', { length: 40 }).$type<BookFileExtensionItemCode>(),
    renamedAt: timestamp('renamed_at', { withTimezone: true }),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    index('book_file_extension_renames_batch_id_idx').on(t.batchId),
    index('book_file_extension_renames_run_id_idx').on(t.runId),
    index('book_file_extension_renames_undo_run_id_idx').on(t.undoRunId),
    index('book_file_extension_renames_book_file_id_idx').on(t.bookFileId),
    index('book_file_extension_renames_created_idx').on(sql`${t.createdAt} desc`, sql`${t.id} desc`),
    index('book_file_extension_renames_in_flight_idx')
      .on(t.status)
      .where(sql`${t.status} in ('renaming', 'undoing')`),
    // One open rename per file: a second confirm while the first waits cannot plan the same file twice.
    uniqueIndex('book_file_extension_renames_open_file_uidx')
      .on(t.bookFileId)
      .where(sql`${t.status} in ('planned', 'renaming', 'undoing')`),
    check('book_file_extension_renames_status_chk', sql`${t.status} in ('planned', 'renaming', 'renamed', 'skipped', 'failed', 'undoing', 'undone')`),
  ],
);

export type BookFileExtensionRenameRow = typeof bookFileExtensionRenames.$inferSelect;
export type NewBookFileExtensionRenameRow = typeof bookFileExtensionRenames.$inferInsert;
