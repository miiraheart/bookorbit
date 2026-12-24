import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from 'fs/promises';
import type { Mock } from 'vitest';
import { tmpdir } from 'os';
import { join } from 'path';

import type { BookFileExtensionRenameRow } from '../../db/schema';
import { bookOperationLockKey } from '../../common/services/file-lock.service';
import { BookFileExtensionExecutorService, SETTLE_RETRY_WAITS_MS } from './book-file-extension-executor.service';
import type { BookFileExtensionRepository } from './book-file-extension.repository';

type Fn = Mock<(...args: never[]) => unknown>;

function manifestRow(directory: string, patch: Partial<BookFileExtensionRenameRow> = {}): BookFileExtensionRenameRow {
  const oldAbsolutePath = join(directory, 'Flowers.epub');
  const newAbsolutePath = join(directory, 'Flowers.pdf');
  return {
    id: 7,
    runId: null,
    undoRunId: null,
    bookFileId: 70,
    bookId: 700,
    libraryId: 1,
    requestedBy: 1,
    oldAbsolutePath,
    newAbsolutePath,
    oldRelPath: 'Flowers.epub',
    newRelPath: 'Flowers.pdf',
    oldFormat: 'epub',
    newFormat: 'pdf',
    oldContentProblem: 'pdf',
    oldBookFolderPath: oldAbsolutePath,
    newBookFolderPath: newAbsolutePath,
    ino: null,
    sizeBytes: null,
    mtime: null,
    status: 'planned',
    code: null,
    renamedAt: null,
    undoneAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...patch,
  };
}

describe('BookFileExtensionExecutorService', () => {
  let directory: string;
  let repo: {
    findFile: Fn;
    findLibraryForFile: Fn;
    takenPaths: Fn;
    setStatus: Fn;
    commitRename: Fn;
    findRow: Fn;
  };
  let selfWrites: { begin: Fn; end: Fn };
  let reconciler: { enqueue: Fn };
  let paths: { beginFileWrites: Fn };
  let lockService: { withLock: Fn };
  let executor: BookFileExtensionExecutorService;
  const editable = new Set([1]);

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'extension-executor-'));
    await writeFile(join(directory, 'Flowers.epub'), '%PDF-1.7 drawing');
    repo = {
      findFile: vi.fn().mockResolvedValue({ id: 70, bookId: 700, absolutePath: join(directory, 'Flowers.epub'), contentProblem: 'pdf' }),
      findLibraryForFile: vi.fn().mockResolvedValue({ libraryId: 1, readOnly: false, allowedFormats: [], folderPath: directory }),
      takenPaths: vi.fn().mockResolvedValue(new Set()),
      setStatus: vi.fn().mockResolvedValue(undefined),
      commitRename: vi.fn().mockResolvedValue(true),
      findRow: vi.fn().mockResolvedValue({ status: 'renaming' }),
    };
    selfWrites = { begin: vi.fn(), end: vi.fn() };
    reconciler = { enqueue: vi.fn().mockResolvedValue(undefined) };
    paths = { beginFileWrites: vi.fn().mockResolvedValue(new DisposableStack()) };
    lockService = { withLock: vi.fn((_key: string, work: () => Promise<unknown>) => work()) };
    executor = new BookFileExtensionExecutorService(
      repo as unknown as BookFileExtensionRepository,
      paths as never,
      lockService as never,
      selfWrites as never,
      reconciler as never,
    );
  });

  afterEach(async () => {
    await chmod(directory, 0o700);
    await rm(directory, { recursive: true, force: true });
  });

  /** Runs work whose retries wait on timers, moving fake time on while real file work goes ahead. */
  async function withFakeWaits<T>(work: () => Promise<T>): Promise<T> {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      let settled = false;
      const pending = work().finally(() => {
        settled = true;
      });
      for (let step = 0; step < 200 && !settled; step++) {
        await new Promise((resolve) => setImmediate(resolve));
        await vi.advanceTimersByTimeAsync(1_000);
      }
      return await pending;
    } finally {
      vi.useRealTimers();
    }
  }

  it('marks the row renaming before the file moves, then commits the database while the paths are still its own', async () => {
    const order: string[] = [];
    repo.setStatus.mockImplementation(async (_id: number, status: string) => {
      order.push(`status:${status}:${(await readdir(directory)).join(',')}`);
    });
    repo.commitRename.mockImplementation(async () => {
      order.push(`commit:${(await readdir(directory)).join(',')}:ended=${selfWrites.end.mock.calls.length}`);
      return true;
    });

    const result = await executor.execute(manifestRow(directory), 'rename', editable);

    expect(result).toEqual({ outcome: 'succeeded' });
    expect(order).toEqual(['status:renaming:Flowers.epub', 'commit:Flowers.pdf:ended=0']);
    expect(selfWrites.end).toHaveBeenCalledOnce();
    expect(repo.commitRename).toHaveBeenCalledWith(
      expect.objectContaining({ direction: 'rename', stat: expect.objectContaining({ sizeBytes: 16 }) }),
    );
    expect(reconciler.enqueue).toHaveBeenCalledWith([700], { filesChanged: true });
  });

  it('puts the file back when the database refuses the change', async () => {
    repo.commitRename.mockRejectedValue(new Error('connection lost'));

    const result = await executor.execute(manifestRow(directory), 'rename', editable);

    expect(result).toMatchObject({ outcome: 'failed', code: 'error' });
    expect(await readdir(directory)).toEqual(['Flowers.epub']);
    expect(repo.setStatus).toHaveBeenLastCalledWith(7, 'failed', 'error');
    expect(selfWrites.end).toHaveBeenCalledOnce();
  });

  it('never renames onto a name the folder already has', async () => {
    await writeFile(join(directory, 'FLOWERS.pdf'), 'other');

    const result = await executor.execute(manifestRow(directory), 'rename', editable);

    expect(result).toEqual({ outcome: 'skipped', code: 'target-exists' });
    expect((await readdir(directory)).sort()).toEqual(['FLOWERS.pdf', 'Flowers.epub']);
    expect(repo.setStatus).toHaveBeenCalledWith(7, 'skipped', 'target-exists');
  });

  it('skips a file whose record moved since the preview', async () => {
    repo.findFile.mockResolvedValue({ id: 70, bookId: 700, absolutePath: join(directory, 'Elsewhere.epub'), contentProblem: 'pdf' });

    expect(await executor.execute(manifestRow(directory), 'rename', editable)).toEqual({ outcome: 'skipped', code: 'file-changed' });
    expect(await readdir(directory)).toEqual(['Flowers.epub']);
  });

  it('skips a file in a library the account can no longer edit', async () => {
    expect(await executor.execute(manifestRow(directory), 'rename', new Set([2]))).toEqual({ outcome: 'skipped', code: 'no-access' });
  });

  it('skips a library that names its formats and leaves the new one out', async () => {
    repo.findLibraryForFile.mockResolvedValue({ libraryId: 1, readOnly: false, allowedFormats: ['epub'], folderPath: directory });
    expect(await executor.execute(manifestRow(directory), 'rename', editable)).toEqual({ outcome: 'skipped', code: 'format-not-allowed' });
  });

  it('undoes a rename back to the old name and leaves a row that is not renamed alone', async () => {
    await executor.execute(manifestRow(directory), 'rename', editable);
    repo.findFile.mockResolvedValue({ id: 70, bookId: 700, absolutePath: join(directory, 'Flowers.pdf'), contentProblem: null });

    expect(await executor.execute(manifestRow(directory, { status: 'renamed' }), 'undo', editable)).toEqual({ outcome: 'succeeded' });
    expect(await readdir(directory)).toEqual(['Flowers.epub']);
    expect(await executor.execute(manifestRow(directory, { status: 'undone' }), 'undo', editable)).toEqual({
      outcome: 'skipped',
      code: 'not-renamed',
    });
  });

  it('keeps the new name when the commit landed before its error came back', async () => {
    repo.commitRename.mockRejectedValue(new Error('connection lost after commit'));
    repo.findRow.mockResolvedValue({ status: 'renamed' });

    expect(await executor.execute(manifestRow(directory), 'rename', editable)).toEqual({ outcome: 'succeeded' });
    expect(await readdir(directory)).toEqual(['Flowers.pdf']);
    expect(repo.setStatus).not.toHaveBeenCalledWith(7, 'failed', 'error');
  });

  it('moves the database forward when the file cannot go back', async () => {
    repo.commitRename
      .mockImplementationOnce(async () => {
        await chmod(directory, 0o500);
        throw new Error('connection lost');
      })
      .mockResolvedValueOnce(true);

    expect(await executor.execute(manifestRow(directory), 'rename', editable)).toEqual({ outcome: 'succeeded' });
    expect(repo.commitRename).toHaveBeenCalledTimes(2);
    expect(await readdir(directory)).toEqual(['Flowers.pdf']);
  });

  it('never moves the file back over a new file that took its old name meanwhile', async () => {
    repo.commitRename
      .mockImplementationOnce(async () => {
        await writeFile(join(directory, 'Flowers.epub'), 'a new download');
        throw new Error('connection lost');
      })
      .mockResolvedValueOnce(true);

    expect(await executor.execute(manifestRow(directory), 'rename', editable)).toEqual({ outcome: 'succeeded' });
    expect(await readFile(join(directory, 'Flowers.epub'), 'utf8')).toBe('a new download');
    expect(await readFile(join(directory, 'Flowers.pdf'), 'utf8')).toBe('%PDF-1.7 drawing');
  });

  it('asks the database again before giving up, and puts the file back once it answers', async () => {
    repo.commitRename.mockRejectedValue(new Error('connection lost'));
    repo.findRow.mockRejectedValueOnce(new Error('connection lost')).mockResolvedValueOnce({ status: 'renaming' });

    const result = await withFakeWaits(() => executor.execute(manifestRow(directory), 'rename', editable));

    expect(result).toMatchObject({ outcome: 'failed', code: 'error' });
    expect(await readdir(directory)).toEqual(['Flowers.epub']);
    expect(repo.setStatus).toHaveBeenLastCalledWith(7, 'failed', 'error');
    expect(selfWrites.end).toHaveBeenCalledOnce();
  });

  it('leaves the row in flight for the boot check when the database never answers, keeping the paths its own until then', async () => {
    repo.commitRename.mockRejectedValue(new Error('connection lost'));
    const endedWhileAsking: number[] = [];
    repo.findRow.mockImplementation(() => {
      endedWhileAsking.push(selfWrites.end.mock.calls.length);
      return Promise.reject(new Error('connection lost'));
    });

    const result = await withFakeWaits(() => executor.execute(manifestRow(directory), 'rename', editable));

    expect(result).toMatchObject({ outcome: 'failed', code: 'error' });
    expect(endedWhileAsking).toEqual(SETTLE_RETRY_WAITS_MS.map(() => 0));
    expect(await readdir(directory)).toEqual(['Flowers.pdf']);
    expect(repo.setStatus).not.toHaveBeenCalledWith(7, 'failed', 'error');
  });

  it('keeps the file renamed and says why when an undo cannot run', async () => {
    const result = await executor.execute(manifestRow(directory, { status: 'renamed' }), 'undo', editable);

    expect(result).toEqual({ outcome: 'skipped', code: 'file-changed' });
    expect(repo.setStatus).toHaveBeenCalledWith(7, 'renamed', 'file-changed');
  });

  it('skips a file whose size changed since the owner confirmed it', async () => {
    const result = await executor.execute(manifestRow(directory, { sizeBytes: 999 }), 'rename', editable);

    expect(result).toEqual({ outcome: 'skipped', code: 'file-changed' });
    expect(await readdir(directory)).toEqual(['Flowers.epub']);
  });

  it('skips a file whose bytes are no longer a PDF, even when the record still says so', async () => {
    await writeFile(join(directory, 'Flowers.epub'), Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]));

    expect(await executor.execute(manifestRow(directory), 'rename', editable)).toEqual({ outcome: 'skipped', code: 'file-changed' });
    expect(await readdir(directory)).toEqual(['Flowers.epub']);
  });

  it('skips a file that now belongs to another book', async () => {
    repo.findFile.mockResolvedValue({ id: 70, bookId: 701, absolutePath: join(directory, 'Flowers.epub'), contentProblem: 'pdf' });

    expect(await executor.execute(manifestRow(directory), 'rename', editable)).toEqual({ outcome: 'skipped', code: 'file-changed' });
  });

  it('checks the new name again once the paths are held, so a file written meanwhile is never replaced', async () => {
    paths.beginFileWrites.mockImplementation(async () => {
      await writeFile(join(directory, 'Flowers.pdf'), 'written meanwhile');
      return new DisposableStack();
    });

    expect(await executor.execute(manifestRow(directory), 'rename', editable)).toEqual({ outcome: 'skipped', code: 'target-exists' });
    expect((await readdir(directory)).sort()).toEqual(['Flowers.epub', 'Flowers.pdf']);
    expect(repo.setStatus).not.toHaveBeenCalledWith(7, 'renaming');
  });

  describe('recover', () => {
    it('holds the book while it settles the row, as a run does', async () => {
      await executor.recover(manifestRow(directory, { status: 'renaming' }));
      expect(lockService.withLock).toHaveBeenCalledWith(bookOperationLockKey(700), expect.any(Function));
    });

    it('commits the database half when the crash came after the rename', async () => {
      await executor.execute(manifestRow(directory), 'rename', editable);
      repo.commitRename.mockClear();

      expect(await executor.recover(manifestRow(directory, { status: 'renaming' }))).toBe('committed');
      expect(repo.commitRename).toHaveBeenCalledWith(expect.objectContaining({ direction: 'rename' }));
    });

    it('puts the row back to planned when the file never moved', async () => {
      expect(await executor.recover(manifestRow(directory, { status: 'renaming' }))).toBe('reverted');
      expect(repo.setStatus).toHaveBeenCalledWith(7, 'planned');
      expect(repo.commitRename).not.toHaveBeenCalled();
    });

    it('fails the row when neither name is on disk', async () => {
      await rm(join(directory, 'Flowers.epub'));
      expect(await executor.recover(manifestRow(directory, { status: 'renaming' }))).toBe('failed');
      expect(repo.setStatus).toHaveBeenCalledWith(7, 'failed', 'file-missing');
    });
  });
});
