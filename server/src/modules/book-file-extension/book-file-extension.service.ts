import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, type OnModuleInit, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { stat } from 'fs/promises';
import { relative } from 'path';

import {
  AuditAction,
  AuditResource,
  BOOK_FILE_EXTENSION_PREVIEW_LIMIT,
  BOOK_FILE_EXTENSION_PREVIEW_STATUSES,
  type BookFileExtensionBatch,
  type BookFileExtensionHistory,
  type BookFileExtensionPreview,
  type BookFileExtensionPreviewItem,
  type BookFileExtensionPreviewStatus,
  type BookFileExtensionRunStarted,
  type BookFileExtensionTargetFormat,
} from '@bookorbit/types';

import { BookChangesService } from '../../common/book-changes/book-changes.service';
import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import { libraryFilePolicy } from '../../common/services/library-file-policy';
import { LibraryOperationGate, type LibraryOperationRelease } from '../../common/services/library-operation-gate.service';
import type { RequestUser } from '../../common/types/request-user';
import { pathExists } from '../../common/utils/file-move.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { BulkRunRow, NewBookFileExtensionRenameRow } from '../../db/schema';
import type { BulkItemOutcome, BulkRunEnd } from '../bulk-runs/bulk-run-handler';
import { BulkRunsService, managesBulkRuns } from '../bulk-runs/bulk-runs.service';
import { BookFileExtensionExecutorService, type RenameDirection } from './book-file-extension-executor.service';
import { formatAllowed, nameTakenOnDisk, renamedPath, targetFormatFor, type FolderListings } from './book-file-extension-targets';
import { BookFileExtensionRepository, type ProblemFileRow } from './book-file-extension.repository';

const RUN_EVENT = 'book_file_extension.run';
const HISTORY_BATCHES = 20;

export interface BookFileExtensionRunOptions {
  direction: RenameDirection;
  libraryIds: number[];
}

export interface BookFileExtensionRunState {
  direction: RenameDirection;
  editable: ReadonlySet<number>;
  release: LibraryOperationRelease;
}

interface PlannedFile {
  item: BookFileExtensionPreviewItem;
  row: ProblemFileRow;
  newAbsolutePath: string | null;
}

function emptyTotals(): Record<BookFileExtensionPreviewStatus, number> {
  return Object.fromEntries(BOOK_FILE_EXTENSION_PREVIEW_STATUSES.map((status) => [status, 0])) as Record<BookFileExtensionPreviewStatus, number>;
}

function isLibraryId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

export function bookFileExtensionDoneEvent(run: BulkRunRow): object {
  return { type: 'done', runId: run.id, status: run.status, succeeded: run.succeeded, skipped: run.skipped, failed: run.failed };
}

/**
 * Files named `.epub` that hold a PDF or a Kindle book: the preview of each file's rename, the run
 * that renames the confirmed files (a bulk run, so it shows in Jobs), and the undo of a batch.
 * Nothing here runs on a schedule; a run only starts from a confirmed preview.
 */
@Injectable()
export class BookFileExtensionService implements OnModuleInit {
  private readonly logger = new Logger(BookFileExtensionService.name);
  private bootRecoveryDone = false;

  constructor(
    private readonly repo: BookFileExtensionRepository,
    private readonly executor: BookFileExtensionExecutorService,
    private readonly libraryScope: LibraryScopeService,
    private readonly libraryGate: LibraryOperationGate,
    private readonly bulkRuns: BulkRunsService,
    @Optional() private readonly bookChanges?: BookChangesService,
  ) {}

  /**
   * Settles every rename a stop left half done, holding its libraries. It runs in `onModuleInit`, which
   * Nest completes before any `onApplicationBootstrap`, where the run dispatcher, the file watcher and
   * the startup scan begin, so none of them sees a half-renamed file.
   */
  async onModuleInit(): Promise<void> {
    let release: LibraryOperationRelease | null = null;
    try {
      const rows = await this.repo.inFlight();
      const libraryIds = [...new Set(rows.flatMap((row) => (row.libraryId == null ? [] : [row.libraryId])))];
      if (libraryIds.length > 0) {
        release = this.libraryGate.tryAcquireAll(libraryIds, 'file_extension_fix');
        if (!release) {
          this.logger.warn(`[${RUN_EVENT}] [fail] count=${rows.length} - libraries busy at boot, interrupted renames left for the next start`);
          return;
        }
      }
      for (const row of rows) {
        const outcome = await this.executor.recover(row).catch((error: Error) => {
          this.logger.warn(
            `[${RUN_EVENT}] [fail] renameId=${row.id} error="${sanitizeLogValue(error.message)}" - could not settle an interrupted rename`,
          );
          return 'failed' as const;
        });
        this.logger.warn(`[${RUN_EVENT}] [end] renameId=${row.id} outcome=${outcome} - interrupted rename settled at boot`);
      }
    } catch (error) {
      this.logger.warn(
        `[${RUN_EVENT}] [fail] error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - could not check for interrupted renames`,
      );
    } finally {
      release?.();
      this.bootRecoveryDone = true;
    }
  }

  isContinuable(): boolean {
    return this.bootRecoveryDone;
  }

  async preview(user: RequestUser): Promise<BookFileExtensionPreview> {
    const editable = await this.libraryScope.editableIds(user);
    const rows = await this.repo.listProblemFiles(editable, BOOK_FILE_EXTENSION_PREVIEW_LIMIT + 1);
    const truncated = rows.length > BOOK_FILE_EXTENSION_PREVIEW_LIMIT;
    const planned = await this.plan(rows.slice(0, BOOK_FILE_EXTENSION_PREVIEW_LIMIT));
    const totalByStatus = emptyTotals();
    for (const { item } of planned) totalByStatus[item.status]++;
    return { items: planned.map(({ item }) => item), truncated, totalByStatus };
  }

  /**
   * Plans the confirmed files again on the server, writes the manifest rows for those still ready,
   * then queues the run over those rows. Files no longer ready are left out, never renamed.
   */
  async startRun(fileIds: number[], user: RequestUser): Promise<BookFileExtensionRunStarted> {
    const ids = [...new Set(fileIds)];
    if (ids.length === 0) throw new BadRequestException('Choose at least one file to rename');
    if (ids.length > BOOK_FILE_EXTENSION_PREVIEW_LIMIT)
      throw new BadRequestException(`At most ${BOOK_FILE_EXTENSION_PREVIEW_LIMIT} files can be renamed at once`);
    const editable = new Set(await this.libraryScope.editableIds(user));
    const rows = (await this.repo.findProblemFiles(ids)).filter((row) => editable.has(row.libraryId));
    await this.repo.releaseStalePlanned(rows.map((row) => row.fileId));
    const ready = (await this.plan(rows)).filter((planned) => planned.item.status === 'ready' && planned.newAbsolutePath);
    if (ready.length === 0) throw new ConflictException('None of these files can be renamed now. Reload the list to see why.');

    const batchId = randomUUID();
    const manifest: NewBookFileExtensionRenameRow[] = [];
    for (const { row, item, newAbsolutePath } of ready) {
      const info = await stat(row.absolutePath, { bigint: true });
      const singleFileBook = row.bookFolderPath === row.absolutePath;
      manifest.push({
        batchId,
        bookFileId: row.fileId,
        bookId: row.bookId,
        libraryId: row.libraryId,
        requestedBy: user.id,
        oldAbsolutePath: row.absolutePath,
        newAbsolutePath: newAbsolutePath!,
        oldRelPath: item.currentRelPath,
        newRelPath: item.newRelPath!,
        oldFormat: row.format ?? 'epub',
        newFormat: item.newFormat!,
        oldContentProblem: row.contentProblem,
        oldBookFolderPath: singleFileBook ? row.absolutePath : null,
        newBookFolderPath: singleFileBook ? newAbsolutePath : null,
        ino: info.ino,
        sizeBytes: Number(info.size),
        mtime: new Date(Number(info.mtimeMs)),
      });
    }

    let renameIds: number[];
    try {
      renameIds = await this.repo.insertPlanned(manifest);
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException('One of these files already has a rename waiting. Reload the list.');
      throw error;
    }
    const libraryIds = [...new Set(ready.map(({ row }) => row.libraryId))];
    const run = await this.queue(
      'rename',
      renameIds,
      libraryIds,
      user,
      `Renamed ${renameIds.length} file${renameIds.length === 1 ? '' : 's'} to their real extension`,
    );
    return { runId: run.id, total: renameIds.length };
  }

  /** Puts every renamed file of a batch back under its old name, as a run of its own. */
  async startUndo(batchId: string, user: RequestUser): Promise<BookFileExtensionRunStarted> {
    const rows = await this.repo.undoableRows(batchId, await this.libraryScope.editableIds(user));
    if (rows.length === 0) throw new NotFoundException('Nothing in this batch can be undone');
    const run = await this.queue(
      'undo',
      rows.map((row) => row.id),
      [...new Set(rows.flatMap((row) => (row.libraryId == null ? [] : [row.libraryId])))],
      user,
      `Undid the rename of ${rows.length} file${rows.length === 1 ? '' : 's'}`,
    );
    return { runId: run.id, total: rows.length };
  }

  private async queue(direction: RenameDirection, renameIds: number[], libraryIds: number[], user: RequestUser, description: string) {
    let run: BulkRunRow;
    try {
      run = await this.bulkRuns.create(
        {
          kind: 'book-file-extension',
          subjectIds: renameIds,
          options: { direction, libraryIds } satisfies BookFileExtensionRunOptions,
          actor: user,
          audit: { action: AuditAction.BookFileExtensionRename, resource: AuditResource.Book, description: () => description, meta: { direction } },
        },
        null,
      );
    } catch (error) {
      if (direction === 'rename') for (const id of renameIds) await this.repo.setStatus(id, 'skipped', 'not-renamed');
      throw error;
    }
    await this.repo.attachRun(renameIds, run.id, direction);
    this.logger.log(`[${RUN_EVENT}] [end] runId=${run.id} userId=${user.id} direction=${direction} count=${renameIds.length} - rename run queued`);
    return run;
  }

  async history(user: RequestUser): Promise<BookFileExtensionHistory> {
    const editable = await this.libraryScope.editableIds(user);
    const editableSet = new Set(editable);
    const libraryIds = managesBulkRuns(user) ? null : editable;
    const batchRows = await this.repo.historyBatches(libraryIds, HISTORY_BATCHES);
    const records = await this.repo.historyRecords(
      batchRows.map((batch) => batch.batchId),
      libraryIds,
    );

    const batches: BookFileExtensionBatch[] = batchRows.map((batch) => {
      const own = records.filter((record) => record.batchId === batch.batchId);
      const renamed = own.filter((record) => record.status === 'renamed');
      const undoable = renamed.filter(
        (record) =>
          !record.undoWaiting && (record.code === null || record.code === 'error') && record.libraryId !== null && editableSet.has(record.libraryId),
      ).length;
      return {
        batchId: batch.batchId,
        createdAt: batch.createdAt.toISOString(),
        requestedBy: batch.requestedBy,
        renamed: renamed.length,
        undone: own.filter((record) => record.status === 'undone').length,
        undoable,
        canUndo: undoable > 0,
        records: own.map((record) => ({
          id: record.id,
          fileId: record.fileId,
          bookId: record.bookId,
          title: record.title,
          oldRelPath: record.oldRelPath,
          newRelPath: record.newRelPath,
          status: record.status,
          code: record.code,
          renamedAt: record.renamedAt?.toISOString() ?? null,
          undoneAt: record.undoneAt?.toISOString() ?? null,
        })),
      };
    });
    return { batches };
  }

  /** Holds the gate on the run's libraries, so no scan reads them while their files are renamed. */
  async prepareRun(run: BulkRunRow, actor: RequestUser): Promise<{ state: BookFileExtensionRunState } | 'busy'> {
    const options = (run.options ?? {}) as Partial<BookFileExtensionRunOptions>;
    const libraryIds = Array.isArray(options.libraryIds) ? options.libraryIds.filter(isLibraryId) : [];
    if (!this.bootRecoveryDone) return 'busy';
    const release = this.libraryGate.tryAcquireAll(libraryIds, 'file_extension_fix');
    if (!release) return 'busy';
    const editable = new Set(await this.libraryScope.editableIds(actor));
    this.logger.log(
      `[${RUN_EVENT}] [start] runId=${run.id} direction=${options.direction ?? 'rename'} total=${run.total} processed=${run.processed} - rename run started`,
    );
    return { state: { direction: options.direction === 'undo' ? 'undo' : 'rename', editable, release } };
  }

  async processItem(renameId: number, state: BookFileExtensionRunState): Promise<BulkItemOutcome> {
    const row = await this.repo.findRow(renameId);
    if (!row) return { outcome: 'skipped', code: 'not-found' };
    const result = await this.executor.execute(row, state.direction, state.editable);
    if (result.outcome === 'succeeded') return { outcome: 'succeeded', stats: { renamed: 1 } };
    return { outcome: result.outcome, code: result.code, message: result.message };
  }

  async finishRun(run: BulkRunRow, state: BookFileExtensionRunState | null, end: BulkRunEnd): Promise<void> {
    try {
      const options = (run.options ?? {}) as Partial<BookFileExtensionRunOptions>;
      if (options.direction !== 'undo') await this.repo.closePlanned(run.id);
      const libraryIds = Array.isArray(options.libraryIds) ? options.libraryIds.filter(isLibraryId) : [];
      if (libraryIds.length > 0) this.bookChanges?.notify({ libraryIds });
      this.logger.log(
        `[${RUN_EVENT}] [end] runId=${run.id} end=${end} succeeded=${run.succeeded} skipped=${run.skipped} failed=${run.failed} - rename run finished`,
      );
    } finally {
      state?.release();
    }
  }

  private async plan(rows: ProblemFileRow[]): Promise<PlannedFile[]> {
    const open = await this.repo.openRenameFileIds(rows.map((row) => row.fileId));
    const targets: Array<{ row: ProblemFileRow; fileExists: boolean; format: BookFileExtensionTargetFormat | null; newAbsolutePath: string | null }> =
      [];
    for (const row of rows) {
      const fileExists = await pathExists(row.absolutePath);
      const format = fileExists ? await targetFormatFor(row.absolutePath, row.contentProblem).catch(() => null) : null;
      targets.push({ row, fileExists, format, newAbsolutePath: format ? renamedPath(row.absolutePath, format) : null });
    }
    const taken = await this.repo.takenPaths(targets.flatMap((target) => (target.newAbsolutePath ? [target.newAbsolutePath] : [])));

    const listings: FolderListings = new Map();
    const planned: PlannedFile[] = [];
    for (const { row, fileExists, format, newAbsolutePath } of targets) {
      const status = await this.statusOf(row, fileExists, format, newAbsolutePath, open, taken, listings);
      planned.push({
        row,
        newAbsolutePath,
        item: {
          fileId: row.fileId,
          bookId: row.bookId,
          title: row.title,
          libraryId: row.libraryId,
          libraryName: row.libraryName,
          contentProblem: row.contentProblem,
          currentRelPath: row.relPath ?? relative(row.libraryFolderPath, row.absolutePath),
          newRelPath: newAbsolutePath ? relative(row.libraryFolderPath, newAbsolutePath) : null,
          newFormat: format,
          status,
        },
      });
    }
    return planned;
  }

  private async statusOf(
    row: ProblemFileRow,
    fileExists: boolean,
    format: BookFileExtensionTargetFormat | null,
    newAbsolutePath: string | null,
    open: Set<number>,
    taken: Set<string>,
    listings: FolderListings,
  ): Promise<BookFileExtensionPreviewStatus> {
    if (!fileExists) return 'file-missing';
    if (!format || !newAbsolutePath) return 'not-renamable';
    if (open.has(row.fileId)) return 'in-progress';
    if (libraryFilePolicy.isReadOnly(row.libraryId, row.libraryReadOnly)) return 'library-read-only';
    if (!formatAllowed(row.allowedFormats, format)) return 'format-not-allowed';
    if (taken.has(newAbsolutePath) || (await nameTakenOnDisk(newAbsolutePath, listings))) return 'target-exists';
    return 'ready';
  }
}
