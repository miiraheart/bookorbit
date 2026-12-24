import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNotNull, isNull, not, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  CONTENT_PROBLEM_REAL_FORMAT,
  type BookFileContentProblem,
  type BookFileExtensionItemCode,
  type BookFileExtensionRenameStatus,
} from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  bookFileExtensionRenames,
  bookFiles,
  bookMetadata,
  books,
  bulkRuns,
  libraries,
  libraryFolders,
  users,
  type BookFileExtensionRenameRow,
  type NewBookFileExtensionRenameRow,
} from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export interface ProblemFileRow {
  fileId: number;
  bookId: number;
  libraryId: number;
  libraryName: string;
  libraryReadOnly: boolean;
  allowedFormats: string[];
  libraryFolderPath: string;
  absolutePath: string;
  relPath: string | null;
  format: string | null;
  contentProblem: BookFileContentProblem;
  bookFolderPath: string;
  title: string | null;
}

/** The library a file is in, as a rename checks it. */
export interface FileLibrary {
  libraryId: number;
  readOnly: boolean;
  allowedFormats: string[];
  folderPath: string;
}

export interface FileStatFields {
  ino: bigint;
  sizeBytes: number;
  mtime: Date;
}

/** What a finished rename (or undo) writes to the file row, the book and the manifest, in one transaction. */
export interface RenameCommit {
  row: BookFileExtensionRenameRow;
  direction: 'rename' | 'undo';
  stat: FileStatFields;
}

export interface HistoryRecordRow {
  id: number;
  batchId: string;
  fileId: number | null;
  bookId: number | null;
  libraryId: number | null;
  title: string | null;
  oldRelPath: string;
  newRelPath: string;
  status: BookFileExtensionRenameStatus;
  code: BookFileExtensionItemCode | null;
  renamedAt: Date | null;
  undoneAt: Date | null;
  undoWaiting: boolean;
}

export interface HistoryBatchRow {
  batchId: string;
  createdAt: Date;
  requestedBy: string | null;
}

const OPEN_STATUSES: BookFileExtensionRenameStatus[] = ['planned', 'renaming', 'undoing'];

/** A run that may still start or continue: waiting, running, or stopped by a restart and not dismissed. */
function runStillOpen(runId: typeof bookFileExtensionRenames.runId | typeof bookFileExtensionRenames.undoRunId) {
  return sql`exists (select 1 from ${bulkRuns} where ${bulkRuns.id} = ${runId} and (${bulkRuns.status} in ('queued', 'running') or (${bulkRuns.status} = 'interrupted' and ${bulkRuns.dismissedAt} is null)))`;
}

/** A planned row no run will reach. One without a run yet gets a few minutes, the time its run takes to be created. */
const stalePlanned = and(
  eq(bookFileExtensionRenames.status, 'planned'),
  or(
    and(isNull(bookFileExtensionRenames.runId), sql`${bookFileExtensionRenames.createdAt} < now() - interval '10 minutes'`),
    and(isNotNull(bookFileExtensionRenames.runId), not(runStillOpen(bookFileExtensionRenames.runId))),
  ),
)!;

/** A renamed row whose undo is waiting or under way. */
const undoOpen = and(isNotNull(bookFileExtensionRenames.undoRunId), runStillOpen(bookFileExtensionRenames.undoRunId))!;

const RENAMABLE_PROBLEMS = (Object.keys(CONTENT_PROBLEM_REAL_FORMAT) as BookFileContentProblem[]).filter(
  (problem) => CONTENT_PROBLEM_REAL_FORMAT[problem],
);

@Injectable()
export class BookFileExtensionRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  private problemFileSelect() {
    return this.db
      .select({
        fileId: bookFiles.id,
        bookId: books.id,
        libraryId: books.libraryId,
        libraryName: libraries.name,
        libraryReadOnly: libraries.readOnly,
        allowedFormats: libraries.allowedFormats,
        libraryFolderPath: libraryFolders.path,
        absolutePath: bookFiles.absolutePath,
        relPath: bookFiles.relPath,
        format: bookFiles.format,
        contentProblem: sql<BookFileContentProblem>`${bookFiles.contentProblem}`,
        bookFolderPath: books.folderPath,
        title: bookMetadata.title,
      })
      .from(bookFiles)
      .innerJoin(books, eq(books.id, bookFiles.bookId))
      .innerJoin(libraries, eq(libraries.id, books.libraryId))
      .innerJoin(libraryFolders, eq(libraryFolders.id, bookFiles.libraryFolderId))
      .leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id));
  }

  /** Files with a stored content problem in these libraries, oldest first, at most `limit`. */
  /** Files a rename can fix come first, so files no rename fixes never hold them out of a capped list. */
  async listProblemFiles(libraryIds: number[], limit: number): Promise<ProblemFileRow[]> {
    if (libraryIds.length === 0) return [];
    return this.problemFileSelect()
      .where(and(isNotNull(bookFiles.contentProblem), inArray(books.libraryId, libraryIds), eq(books.status, 'present')))
      .orderBy(desc(inArray(bookFiles.contentProblem, RENAMABLE_PROBLEMS)), asc(bookFiles.id))
      .limit(limit);
  }

  async findProblemFiles(fileIds: number[]): Promise<ProblemFileRow[]> {
    if (fileIds.length === 0) return [];
    return this.problemFileSelect().where(and(inArray(bookFiles.id, fileIds), isNotNull(bookFiles.contentProblem)));
  }

  async findFile(
    fileId: number,
  ): Promise<{ id: number; bookId: number; absolutePath: string; contentProblem: BookFileContentProblem | null } | null> {
    const [row] = await this.db
      .select({ id: bookFiles.id, bookId: bookFiles.bookId, absolutePath: bookFiles.absolutePath, contentProblem: bookFiles.contentProblem })
      .from(bookFiles)
      .where(eq(bookFiles.id, fileId));
    return row ?? null;
  }

  async findLibraryForFile(fileId: number): Promise<FileLibrary | null> {
    const [row] = await this.db
      .select({ libraryId: books.libraryId, readOnly: libraries.readOnly, allowedFormats: libraries.allowedFormats, folderPath: libraryFolders.path })
      .from(bookFiles)
      .innerJoin(books, eq(books.id, bookFiles.bookId))
      .innerJoin(libraries, eq(libraries.id, books.libraryId))
      .innerJoin(libraryFolders, eq(libraryFolders.id, bookFiles.libraryFolderId))
      .where(eq(bookFiles.id, fileId));
    return row ?? null;
  }

  /** Files with a rename under way, or planned in a run that can still start or continue. */
  async openRenameFileIds(fileIds: number[]): Promise<Set<number>> {
    if (fileIds.length === 0) return new Set();
    const rows = await this.db
      .select({ fileId: bookFileExtensionRenames.bookFileId })
      .from(bookFileExtensionRenames)
      .where(and(inArray(bookFileExtensionRenames.bookFileId, fileIds), inArray(bookFileExtensionRenames.status, OPEN_STATUSES), not(stalePlanned)));
    return new Set(rows.flatMap((row) => (row.fileId == null ? [] : [row.fileId])));
  }

  /**
   * Frees the files of planned rows whose run will never reach them: it ended, was dismissed after a
   * stop, was deleted with the Jobs history, or was never created because the server stopped first.
   */
  async releaseStalePlanned(fileIds: number[]): Promise<void> {
    if (fileIds.length === 0) return;
    await this.db
      .update(bookFileExtensionRenames)
      .set({ status: 'skipped', code: 'not-renamed' })
      .where(and(inArray(bookFileExtensionRenames.bookFileId, fileIds), stalePlanned));
  }

  /** The paths among these that a recorded file or a book (a missing one too) already holds. */
  async takenPaths(paths: string[]): Promise<Set<string>> {
    if (paths.length === 0) return new Set();
    const [fileRows, bookRows] = await Promise.all([
      this.db.select({ path: bookFiles.absolutePath }).from(bookFiles).where(inArray(bookFiles.absolutePath, paths)),
      this.db.select({ path: books.folderPath }).from(books).where(inArray(books.folderPath, paths)),
    ]);
    return new Set([...fileRows, ...bookRows].map((row) => row.path));
  }

  async insertPlanned(rows: NewBookFileExtensionRenameRow[]): Promise<number[]> {
    if (rows.length === 0) return [];
    const inserted = await this.db.insert(bookFileExtensionRenames).values(rows).returning({ id: bookFileExtensionRenames.id });
    return inserted.map((row) => row.id);
  }

  async attachRun(ids: number[], runId: string, direction: 'rename' | 'undo'): Promise<void> {
    if (ids.length === 0) return;
    await this.db
      .update(bookFileExtensionRenames)
      .set(direction === 'rename' ? { runId } : { undoRunId: runId })
      .where(inArray(bookFileExtensionRenames.id, ids));
  }

  async findRow(id: number): Promise<BookFileExtensionRenameRow | null> {
    const [row] = await this.db.select().from(bookFileExtensionRenames).where(eq(bookFileExtensionRenames.id, id));
    return row ?? null;
  }

  async setStatus(id: number, status: BookFileExtensionRenameStatus, code: BookFileExtensionItemCode | null = null): Promise<void> {
    await this.db.update(bookFileExtensionRenames).set({ status, code }).where(eq(bookFileExtensionRenames.id, id));
  }

  /** Rows of a rename run that never started, after a cancel or a stop: they no longer block their file. */
  async closePlanned(runId: string): Promise<void> {
    await this.db
      .update(bookFileExtensionRenames)
      .set({ status: 'skipped', code: 'not-renamed' })
      .where(and(eq(bookFileExtensionRenames.runId, runId), eq(bookFileExtensionRenames.status, 'planned')));
  }

  async inFlight(): Promise<BookFileExtensionRenameRow[]> {
    return this.db
      .select()
      .from(bookFileExtensionRenames)
      .where(inArray(bookFileExtensionRenames.status, ['renaming', 'undoing']))
      .orderBy(asc(bookFileExtensionRenames.id));
  }

  /**
   * The file row, the book's folder when it is the file itself, and the manifest row, together. A
   * file row that no longer sits at the path the rename started from is left alone and reported.
   */
  async commitRename({ row, direction, stat }: RenameCommit): Promise<boolean> {
    const forward = direction === 'rename';
    const from = forward ? row.oldAbsolutePath : row.newAbsolutePath;
    const to = forward ? row.newAbsolutePath : row.oldAbsolutePath;
    const relPath = forward ? row.newRelPath : row.oldRelPath;
    const folderFrom = forward ? row.oldBookFolderPath : row.newBookFolderPath;
    const folderTo = forward ? row.newBookFolderPath : row.oldBookFolderPath;
    return this.db.transaction(async (tx) => {
      if (row.bookFileId == null) return false;
      const updated = await tx
        .update(bookFiles)
        .set({
          absolutePath: to,
          relPath,
          format: forward ? row.newFormat : row.oldFormat,
          contentProblem: forward ? null : row.oldContentProblem,
          ino: stat.ino,
          sizeBytes: stat.sizeBytes,
          mtime: stat.mtime,
        })
        .where(and(eq(bookFiles.id, row.bookFileId), eq(bookFiles.absolutePath, from)))
        .returning({ id: bookFiles.id });
      if (updated.length === 0) return false;
      if (row.bookId != null && folderFrom && folderTo) {
        await tx
          .update(books)
          .set({ folderPath: folderTo })
          .where(and(eq(books.id, row.bookId), eq(books.folderPath, folderFrom)));
      }
      const now = new Date();
      await tx
        .update(bookFileExtensionRenames)
        .set(forward ? { status: 'renamed', code: null, renamedAt: now, ino: stat.ino } : { status: 'undone', code: null, undoneAt: now })
        .where(eq(bookFileExtensionRenames.id, row.id));
      return true;
    });
  }

  /** The newest batches the caller may see: every batch for a manager, else those in their libraries. */
  async historyBatches(libraryIds: number[] | null, limit: number): Promise<HistoryBatchRow[]> {
    if (libraryIds !== null && libraryIds.length === 0) return [];
    return this.db
      .select({
        batchId: bookFileExtensionRenames.batchId,
        createdAt: sql<Date>`min(${bookFileExtensionRenames.createdAt})`.mapWith((value: string | Date) => new Date(value)),
        requestedBy: sql<string | null>`min(${users.username})`,
      })
      .from(bookFileExtensionRenames)
      .leftJoin(users, eq(users.id, bookFileExtensionRenames.requestedBy))
      .where(libraryIds === null ? undefined : inArray(bookFileExtensionRenames.libraryId, libraryIds))
      .groupBy(bookFileExtensionRenames.batchId)
      .orderBy(desc(sql`min(${bookFileExtensionRenames.createdAt})`), desc(bookFileExtensionRenames.batchId))
      .limit(limit);
  }

  async historyRecords(batchIds: string[], libraryIds: number[] | null): Promise<HistoryRecordRow[]> {
    if (batchIds.length === 0) return [];
    return this.db
      .select({
        id: bookFileExtensionRenames.id,
        batchId: bookFileExtensionRenames.batchId,
        fileId: bookFileExtensionRenames.bookFileId,
        bookId: bookFileExtensionRenames.bookId,
        libraryId: bookFileExtensionRenames.libraryId,
        title: bookMetadata.title,
        oldRelPath: bookFileExtensionRenames.oldRelPath,
        newRelPath: bookFileExtensionRenames.newRelPath,
        status: bookFileExtensionRenames.status,
        code: bookFileExtensionRenames.code,
        renamedAt: bookFileExtensionRenames.renamedAt,
        undoneAt: bookFileExtensionRenames.undoneAt,
        undoWaiting: sql<boolean>`${undoOpen}`,
      })
      .from(bookFileExtensionRenames)
      .leftJoin(bookMetadata, eq(bookMetadata.bookId, bookFileExtensionRenames.bookId))
      .where(
        and(
          inArray(bookFileExtensionRenames.batchId, batchIds),
          libraryIds === null ? undefined : inArray(bookFileExtensionRenames.libraryId, libraryIds),
        ),
      )
      .orderBy(asc(bookFileExtensionRenames.id));
  }

  /** Renamed rows of a batch in these libraries whose undo is not already waiting or under way, nor refused for good (an `error` may be tried again). */
  async undoableRows(batchId: string, libraryIds: number[] | null): Promise<BookFileExtensionRenameRow[]> {
    return this.db
      .select()
      .from(bookFileExtensionRenames)
      .where(
        and(
          eq(bookFileExtensionRenames.batchId, batchId),
          eq(bookFileExtensionRenames.status, 'renamed'),
          or(isNull(bookFileExtensionRenames.code), eq(bookFileExtensionRenames.code, 'error')),
          libraryIds === null ? undefined : inArray(bookFileExtensionRenames.libraryId, libraryIds),
          not(undoOpen),
        ),
      )
      .orderBy(asc(bookFileExtensionRenames.id));
  }
}
