import { Injectable, Logger, Optional } from '@nestjs/common';
import { stat as statFile } from 'fs/promises';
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
import { identifyContentProblem } from '../reader/epub/epub-file-inspection';
import { formatAllowed, nameTakenOnDisk, targetFormatFor } from './book-file-extension-targets';
import { BookFileExtensionRepository, type FileLibrary } from './book-file-extension.repository';

const ITEM_EVENT = 'book_file_extension.item';
/** How long a failed rename waits for the database before leaving the row to the boot check. */
export const SETTLE_RETRY_WAITS_MS = [0, 1_000, 5_000, 15_000];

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

    const checked = await this.checkRecord(row, bookId, from, forward, editableLibraryIds);
    if ('refusal' in checked) return this.skip(row, bookId, direction, checked.refusal);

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
    let refusal: BookFileExtensionItemCode | null = null;
    try {
      using _writes = await this.paths.beginFileWrites([from, to], [library.libraryId]);
      refusal = await this.checkDisk(row, from, to, forward);
      if (!refusal) {
        await this.repo.setStatus(row.id, forward ? 'renaming' : 'undoing');
        const { stat } = await moveFile(from, to);
        moved = true;
        if (!(await this.repo.commitRename({ row, direction, stat }))) throw new Error('the file record moved while it was renamed');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const settled = await this.settleFailure(row, from, to, forward, moved);
      this.logger.warn(
        `[${ITEM_EVENT}] [fail] renameId=${row.id} bookId=${bookId} direction=${direction} durationMs=${Date.now() - startedAt} moved=${moved} settled=${settled} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(message)}" - rename failed`,
      );
      if (settled !== 'landed') return { outcome: 'failed', code: 'error', message };
    } finally {
      this.selfWriteRegistry.end(suppressed);
    }
    if (refusal) return this.skip(row, bookId, direction, refusal);

    void this.coverReconciler?.enqueue([bookId], { filesChanged: true });
    this.logger.log(
      `[${ITEM_EVENT}] [end] renameId=${row.id} bookId=${bookId} direction=${direction} durationMs=${Date.now() - startedAt} from="${sanitizeLogValue(from)}" to="${sanitizeLogValue(to)}" - file renamed`,
    );
    return { outcome: 'succeeded' };
  }

  private async skip(
    row: BookFileExtensionRenameRow,
    bookId: number,
    direction: RenameDirection,
    refusal: BookFileExtensionItemCode,
  ): Promise<RenameItemResult> {
    // An undo that cannot run keeps the file renamed and says why, so the batch stops offering it.
    await this.repo.setStatus(row.id, direction === 'rename' ? 'skipped' : 'renamed', refusal);
    this.logger.log(
      `[${ITEM_EVENT}] [end] renameId=${row.id} bookId=${bookId} direction=${direction} status=skipped code=${refusal} - rename skipped`,
    );
    return { outcome: 'skipped', code: refusal };
  }

  /** The library the file is in when its record still matches the manifest, else why not. */
  private async checkRecord(
    row: BookFileExtensionRenameRow,
    bookId: number,
    from: string,
    forward: boolean,
    editableLibraryIds: ReadonlySet<number>,
  ): Promise<{ library: FileLibrary } | { refusal: BookFileExtensionItemCode }> {
    const file = await this.repo.findFile(row.bookFileId!);
    if (!file) return { refusal: 'not-found' };
    const library = await this.repo.findLibraryForFile(file.id);
    if (!library || !editableLibraryIds.has(library.libraryId)) return { refusal: 'no-access' };
    if (file.bookId !== bookId || file.absolutePath !== from || (forward && file.contentProblem !== row.oldContentProblem))
      return { refusal: 'file-changed' };
    if (libraryFilePolicy.isReadOnly(library.libraryId, library.readOnly)) return { refusal: 'library-read-only' };
    if (forward && !formatAllowed(library.allowedFormats, row.newFormat)) return { refusal: 'format-not-allowed' };
    return { library };
  }

  /** Checked while the paths are held, right before the move, so nothing written since the preview is renamed or replaced. */
  private async checkDisk(row: BookFileExtensionRenameRow, from: string, to: string, forward: boolean): Promise<BookFileExtensionItemCode | null> {
    if (!(await pathExists(from))) return 'file-missing';
    if (forward && !(await this.sameFileAsConfirmed(row, from))) return 'file-changed';
    if ((await nameTakenOnDisk(to)) || (await this.repo.takenPaths([to])).size > 0) return 'target-exists';
    return null;
  }

  /** The file the owner confirmed: same inode, size and time as in the manifest, and bytes that still say the same format. */
  private async sameFileAsConfirmed(row: BookFileExtensionRenameRow, path: string): Promise<boolean> {
    const info = await statFile(path, { bigint: true });
    if (row.ino != null && info.ino !== row.ino) return false;
    if (row.sizeBytes != null && Number(info.size) !== row.sizeBytes) return false;
    if (row.mtime != null && Number(info.mtimeMs) !== row.mtime.getTime()) return false;
    const problem = await identifyContentProblem(path);
    if (!problem || problem !== row.oldContentProblem) return false;
    return (await targetFormatFor(path, problem)) === row.newFormat;
  }

  /**
   * After a failed item, from the manifest row: a commit that landed before the error keeps the new
   * name; otherwise a file that moved goes back. One that cannot go back moves the database forward
   * to the disk, and only when both fail does the row stay in flight for the boot check.
   */
  private async settleFailure(
    row: BookFileExtensionRenameRow,
    from: string,
    to: string,
    forward: boolean,
    moved: boolean,
  ): Promise<'landed' | 'reverted' | 'left'> {
    const current = await this.readRowPatiently(row.id);
    if (current === undefined) {
      this.logger.error(
        `[${ITEM_EVENT}] [fail] renameId=${row.id} moved=${moved} - the database did not answer after a failed rename, left for the boot check`,
      );
      return 'left';
    }
    if (moved && current?.status === (forward ? 'renamed' : 'undone')) return 'landed';
    if (moved) {
      const rollForward = () =>
        statMoved(to)
          .then((stat) => this.repo.commitRename({ row, direction: forward ? 'rename' : 'undo', stat }))
          .catch(() => false);
      // Something new took the old name while the file was away: moving back would replace it.
      if (await nameTakenOnDisk(from)) return (await rollForward()) ? 'landed' : 'left';
      try {
        await moveFileBack(to, from);
      } catch (error) {
        if (await rollForward()) return 'landed';
        this.logger.error(
          `[${ITEM_EVENT}] [fail] renameId=${row.id} from="${sanitizeLogValue(to)}" to="${sanitizeLogValue(from)}" error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - could not put the file back, left for the boot check`,
        );
        return 'left';
      }
    }
    if (current?.status === 'renaming' || current?.status === 'undoing') await this.repo.setStatus(row.id, forward ? 'failed' : 'renamed', 'error');
    return 'reverted';
  }

  /** The manifest row, asked again a few times while the paths stay this server's own; undefined when the database never answers. */
  private async readRowPatiently(id: number): Promise<BookFileExtensionRenameRow | null | undefined> {
    for (const waitMs of SETTLE_RETRY_WAITS_MS) {
      if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
      try {
        return await this.repo.findRow(id);
      } catch {
        // The database is still away; the next wait gives it more time.
      }
    }
    return undefined;
  }

  /**
   * Settles a row a crash left mid-rename, from what is on disk: back to where it was when the old
   * name still exists, renamed when only the new name exists. Holds the book, as a run does.
   */
  async recover(row: BookFileExtensionRenameRow): Promise<'committed' | 'reverted' | 'failed'> {
    if (row.bookId == null) return this.recoverLocked(row);
    return this.lockService.withLock(bookOperationLockKey(row.bookId), () => this.recoverLocked(row));
  }

  private async recoverLocked(row: BookFileExtensionRenameRow): Promise<'committed' | 'reverted' | 'failed'> {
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
