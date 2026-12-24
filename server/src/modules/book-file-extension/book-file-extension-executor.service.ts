import { Injectable, Logger, Optional } from '@nestjs/common';
import { dirname } from 'path';
import type { BookFileExtensionItemCode } from '@bookorbit/types';

import { libraryFilePolicy } from '../../common/services/library-file-policy';
import { SelfWriteRegistry } from '../../common/services/self-write-registry.service';
import { buildSuppressionPaths, moveFile, moveFileBack, pathExists, statMoved } from '../../common/utils/file-move.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { BookFileExtensionRenameRow } from '../../db/schema';
import { FileLockService, bookOperationLockKey } from '../../common/services/file-lock.service';
import { CoverSlotReconciler } from '../metadata/cover-slot-reconciler.service';
import { PathService } from '../path/path.service';
import { formatAllowed, nameTakenOnDisk } from './book-file-extension-targets';
import { BookFileExtensionRepository, type FileLibrary } from './book-file-extension.repository';

const ITEM_EVENT = 'book_file_extension.item';

export type RenameDirection = 'rename' | 'undo';

export type RenameItemResult = { outcome: 'succeeded' } | { outcome: 'skipped' | 'failed'; code: BookFileExtensionItemCode; message?: string };

/**
 * Renames one file to its real extension, or back. Disk first, then the database: the transaction
 * records the inode the rename left (a mergerfs path-hash inode changes with the name). The manifest
 * row says `renaming` before the file moves, so a crash between the two steps is settled at boot.
 * The watcher is told the paths are this server's own write until the database matches the disk,
 * so the old path's unlink never reaches the file row.
 */
@Injectable()
export class BookFileExtensionExecutorService {
  private readonly logger = new Logger(BookFileExtensionExecutorService.name);

  constructor(
    private readonly repo: BookFileExtensionRepository,
    private readonly paths: PathService,
    private readonly lockService: FileLockService,
    private readonly selfWriteRegistry: SelfWriteRegistry,
    @Optional() private readonly coverReconciler?: CoverSlotReconciler,
  ) {}

  async execute(row: BookFileExtensionRenameRow, direction: RenameDirection, editableLibraryIds: ReadonlySet<number>): Promise<RenameItemResult> {
    if (row.bookFileId == null || row.bookId == null) return { outcome: 'skipped', code: 'not-found' };
    if (row.status !== (direction === 'rename' ? 'planned' : 'renamed')) return { outcome: 'skipped', code: 'not-renamed' };
    const bookId = row.bookId;
    return this.lockService.withLock(bookOperationLockKey(bookId), () => this.executeLocked(row, bookId, direction, editableLibraryIds));
  }

  private async executeLocked(
    row: BookFileExtensionRenameRow,
    bookId: number,
    direction: RenameDirection,
    editableLibraryIds: ReadonlySet<number>,
  ): Promise<RenameItemResult> {
    const startedAt = Date.now();
    const forward = direction === 'rename';
    const from = forward ? row.oldAbsolutePath : row.newAbsolutePath;
    const to = forward ? row.newAbsolutePath : row.oldAbsolutePath;

    const checked = await this.check(row, from, to, forward, editableLibraryIds);
    if ('refusal' in checked) {
      const { refusal } = checked;
      if (forward) await this.repo.setStatus(row.id, 'skipped', refusal);
      this.logger.log(
        `[${ITEM_EVENT}] [end] renameId=${row.id} bookId=${bookId} direction=${direction} status=skipped code=${refusal} - rename skipped`,
      );
      return { outcome: 'skipped', code: refusal };
    }

    const { library } = checked;
    const suppressed = buildSuppressionPaths({
      sourcePaths: [from],
      targetPaths: [to],
      sourceFolderPath: dirname(from),
      targetFolderPath: dirname(to),
      roots: [library.folderPath],
    });
    this.selfWriteRegistry.begin(suppressed);
    let moved = false;
    try {
      using _writes = await this.paths.beginFileWrites([from, to], [library.libraryId]);
      await this.repo.setStatus(row.id, forward ? 'renaming' : 'undoing');
      const { stat } = await moveFile(from, to);
      moved = true;
      if (!(await this.repo.commitRename({ row, direction, stat }))) throw new Error('the file record moved while it was renamed');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.settleFailure(row, from, to, forward, moved);
      this.logger.warn(
        `[${ITEM_EVENT}] [fail] renameId=${row.id} bookId=${bookId} direction=${direction} durationMs=${Date.now() - startedAt} moved=${moved} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(message)}" - rename failed`,
      );
      return { outcome: 'failed', code: 'error', message };
    } finally {
      this.selfWriteRegistry.end(suppressed);
    }

    void this.coverReconciler?.enqueue([bookId], { filesChanged: true });
    this.logger.log(
      `[${ITEM_EVENT}] [end] renameId=${row.id} bookId=${bookId} direction=${direction} durationMs=${Date.now() - startedAt} from="${sanitizeLogValue(from)}" to="${sanitizeLogValue(to)}" - file renamed`,
    );
    return { outcome: 'succeeded' };
  }

  /** The library the file is in when it can be renamed now, else why not. */
  private async check(
    row: BookFileExtensionRenameRow,
    from: string,
    to: string,
    forward: boolean,
    editableLibraryIds: ReadonlySet<number>,
  ): Promise<{ library: FileLibrary } | { refusal: BookFileExtensionItemCode }> {
    const file = await this.repo.findFile(row.bookFileId!);
    if (!file) return { refusal: 'not-found' };
    const library = await this.repo.findLibraryForFile(file.id);
    if (!library || !editableLibraryIds.has(library.libraryId)) return { refusal: 'no-access' };
    if (file.absolutePath !== from || (forward && file.contentProblem !== row.oldContentProblem)) return { refusal: 'file-changed' };
    if (libraryFilePolicy.isReadOnly(library.libraryId, library.readOnly)) return { refusal: 'library-read-only' };
    if (forward && !formatAllowed(library.allowedFormats, row.newFormat)) return { refusal: 'format-not-allowed' };
    if (!(await pathExists(from))) return { refusal: 'file-missing' };
    if ((await nameTakenOnDisk(to)) || (await this.repo.takenPaths([to])).size > 0) return { refusal: 'target-exists' };
    return { library };
  }

  /**
   * After a failed item: a file that moved goes back to its old name. One that cannot go back stays
   * `renaming`, so the boot check finishes the database half from what is on disk.
   */
  private async settleFailure(row: BookFileExtensionRenameRow, from: string, to: string, forward: boolean, moved: boolean): Promise<void> {
    if (moved) {
      try {
        await moveFileBack(to, from);
      } catch (error) {
        this.logger.error(
          `[${ITEM_EVENT}] [fail] renameId=${row.id} from="${sanitizeLogValue(to)}" to="${sanitizeLogValue(from)}" error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - could not put the file back, left for the boot check`,
        );
        return;
      }
    }
    const current = await this.repo.findRow(row.id);
    if (current?.status === 'renaming' || current?.status === 'undoing') await this.repo.setStatus(row.id, forward ? 'failed' : 'renamed', 'error');
  }

  /**
   * Settles a row a crash left mid-rename, from what is on disk: back to where it was when the old
   * name still exists, renamed when only the new name exists.
   */
  async recover(row: BookFileExtensionRenameRow): Promise<'committed' | 'reverted' | 'failed'> {
    const forward = row.status === 'renaming';
    const from = forward ? row.oldAbsolutePath : row.newAbsolutePath;
    const to = forward ? row.newAbsolutePath : row.oldAbsolutePath;
    if (await pathExists(from)) {
      // Both names exist only when a copy across filesystems stopped halfway; the copy is left for the owner.
      if (await pathExists(to)) {
        this.logger.warn(
          `[${ITEM_EVENT}] [fail] renameId=${row.id} path="${sanitizeLogValue(to)}" - a part copy was left beside the file by a stopped rename`,
        );
      }
      await this.repo.setStatus(row.id, forward ? 'planned' : 'renamed');
      return 'reverted';
    }
    if ((await pathExists(to)) && (await this.repo.commitRename({ row, direction: forward ? 'rename' : 'undo', stat: await statMoved(to) }))) {
      return 'committed';
    }
    await this.repo.setStatus(row.id, forward ? 'failed' : 'renamed', 'file-missing');
    return 'failed';
  }
}
