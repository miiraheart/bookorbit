import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Mock } from 'vitest';

import type { RequestUser } from '../../common/types/request-user';
import type { BulkRunRow } from '../../db/schema';
import type { BookFileExtensionRepository, ProblemFileRow } from './book-file-extension.repository';
import { BookFileExtensionService } from './book-file-extension.service';

type Fn = Mock<(...args: never[]) => unknown>;

const user = { id: 1, username: 'mira', isSuperuser: false, active: true, permissions: ['manage_libraries'] } as unknown as RequestUser;

describe('BookFileExtensionService', () => {
  let directory: string;
  let repo: Record<string, Fn>;
  let executor: { execute: Fn; recover: Fn };
  let scope: { editableIds: Fn };
  let gate: { tryAcquireAll: Fn };
  let bulkRuns: { create: Fn };
  let bookChanges: { notify: Fn };
  let service: BookFileExtensionService;

  function problemFile(name: string, patch: Partial<ProblemFileRow> = {}): ProblemFileRow {
    return {
      fileId: patch.fileId ?? 10,
      bookId: 100,
      libraryId: 1,
      libraryName: 'Read Later',
      libraryReadOnly: false,
      allowedFormats: [],
      libraryFolderPath: directory,
      absolutePath: join(directory, name),
      relPath: name,
      format: 'epub',
      contentProblem: 'pdf',
      bookFolderPath: join(directory, name),
      title: 'Flowers',
      ...patch,
    };
  }

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'extension-service-'));
    repo = {
      listProblemFiles: vi.fn().mockResolvedValue([]),
      findProblemFiles: vi.fn().mockResolvedValue([]),
      openRenameFileIds: vi.fn().mockResolvedValue(new Set()),
      takenPaths: vi.fn().mockResolvedValue(new Set()),
      insertPlanned: vi.fn().mockResolvedValue([501]),
      attachRun: vi.fn().mockResolvedValue(undefined),
      setStatus: vi.fn().mockResolvedValue(undefined),
      undoableRows: vi.fn().mockResolvedValue([]),
      releaseStalePlanned: vi.fn().mockResolvedValue(undefined),
      findRow: vi.fn(),
      closePlanned: vi.fn().mockResolvedValue(undefined),
      inFlight: vi.fn().mockResolvedValue([]),
      historyBatches: vi.fn().mockResolvedValue([]),
      historyRecords: vi.fn().mockResolvedValue([]),
    };
    executor = { execute: vi.fn(), recover: vi.fn() };
    scope = { editableIds: vi.fn().mockResolvedValue([1]) };
    gate = { tryAcquireAll: vi.fn().mockReturnValue(vi.fn()) };
    bulkRuns = { create: vi.fn().mockResolvedValue({ id: 'run-1' }) };
    bookChanges = { notify: vi.fn() };
    service = new BookFileExtensionService(
      repo as unknown as BookFileExtensionRepository,
      executor as never,
      scope as never,
      gate as never,
      bulkRuns as never,
      bookChanges as never,
    );
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  describe('preview', () => {
    it('says for each file whether it can be renamed and why not', async () => {
      for (const name of ['Ready.epub', 'Taken.epub', 'Locked.epub', 'Narrow.epub', 'Cut.epub', 'Waiting.epub'])
        await writeFile(join(directory, name), '%PDF');
      await writeFile(join(directory, 'Taken.pdf'), 'other');
      repo.listProblemFiles.mockResolvedValue([
        problemFile('Ready.epub', { fileId: 1 }),
        problemFile('Taken.epub', { fileId: 2 }),
        problemFile('Locked.epub', { fileId: 3, libraryReadOnly: true }),
        problemFile('Narrow.epub', { fileId: 4, allowedFormats: ['epub'] }),
        problemFile('Cut.epub', { fileId: 5, contentProblem: 'cut-off' }),
        problemFile('Waiting.epub', { fileId: 6 }),
        problemFile('Gone.epub', { fileId: 7 }),
      ]);
      repo.openRenameFileIds.mockResolvedValue(new Set([6]));

      const preview = await service.preview(user);

      expect(preview.items.map((item) => [item.fileId, item.status])).toEqual([
        [1, 'ready'],
        [2, 'target-exists'],
        [3, 'library-read-only'],
        [4, 'format-not-allowed'],
        [5, 'not-renamable'],
        [6, 'in-progress'],
        [7, 'file-missing'],
      ]);
      expect(preview.items[0]).toMatchObject({ currentRelPath: 'Ready.epub', newRelPath: 'Ready.pdf', newFormat: 'pdf' });
      expect(preview.totalByStatus).toMatchObject({ ready: 1, 'target-exists': 1, 'not-renamable': 1 });
      expect(preview.truncated).toBe(false);
      expect(repo.listProblemFiles).toHaveBeenCalledWith([1], 501);
    });

    it('marks a name the database already holds, a missing book at that path too', async () => {
      await writeFile(join(directory, 'Ready.epub'), '%PDF');
      repo.listProblemFiles.mockResolvedValue([problemFile('Ready.epub')]);
      repo.takenPaths.mockResolvedValue(new Set([join(directory, 'Ready.pdf')]));

      expect((await service.preview(user)).items[0]!.status).toBe('target-exists');
    });
  });

  describe('startRun', () => {
    it('writes the manifest before the run exists and queues the run over the manifest rows', async () => {
      await writeFile(join(directory, 'Ready.epub'), '%PDF');
      await writeFile(join(directory, 'Taken.epub'), '%PDF');
      await writeFile(join(directory, 'Taken.pdf'), 'x');
      repo.findProblemFiles.mockResolvedValue([problemFile('Ready.epub', { fileId: 1 }), problemFile('Taken.epub', { fileId: 2 })]);
      const order: string[] = [];
      repo.insertPlanned.mockImplementation(() => {
        order.push('manifest');
        return Promise.resolve([501]);
      });
      bulkRuns.create.mockImplementation(() => {
        order.push('run');
        return Promise.resolve({ id: 'run-1' });
      });

      const started = await service.startRun([1, 2], user);

      expect(started).toEqual({ runId: 'run-1', total: 1 });
      expect(order).toEqual(['manifest', 'run']);
      const [rows] = repo.insertPlanned.mock.calls[0] as unknown as [Array<Record<string, unknown>>];
      expect(rows).toHaveLength(1);
      expect(repo.releaseStalePlanned).toHaveBeenCalledWith([1, 2]);
      expect(rows[0]).toMatchObject({
        batchId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        bookFileId: 1,
        oldAbsolutePath: join(directory, 'Ready.epub'),
        newAbsolutePath: join(directory, 'Ready.pdf'),
        oldFormat: 'epub',
        newFormat: 'pdf',
        oldContentProblem: 'pdf',
        newBookFolderPath: join(directory, 'Ready.pdf'),
        sizeBytes: 4,
      });
      expect(bulkRuns.create).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'book-file-extension', subjectIds: [501], options: { direction: 'rename', libraryIds: [1] } }),
        null,
      );
      expect(repo.attachRun).toHaveBeenCalledWith([501], 'run-1', 'rename');
    });

    it('refuses when no confirmed file can be renamed now, and leaves out files of libraries the account cannot edit', async () => {
      await writeFile(join(directory, 'Ready.epub'), '%PDF');
      repo.findProblemFiles.mockResolvedValue([problemFile('Ready.epub', { libraryId: 9 })]);

      await expect(service.startRun([10], user)).rejects.toBeInstanceOf(ConflictException);
      expect(repo.insertPlanned).not.toHaveBeenCalled();
      expect(bulkRuns.create).not.toHaveBeenCalled();
    });

    it('frees the manifest rows when the run cannot be queued', async () => {
      await writeFile(join(directory, 'Ready.epub'), '%PDF');
      repo.findProblemFiles.mockResolvedValue([problemFile('Ready.epub')]);
      bulkRuns.create.mockRejectedValue(new Error('too many'));

      await expect(service.startRun([10], user)).rejects.toThrow('too many');
      expect(repo.setStatus).toHaveBeenCalledWith(501, 'skipped', 'not-renamed');
    });
  });

  describe('history', () => {
    it('shows every batch to an account that manages runs, but offers Undo only where it can edit the library', async () => {
      const manager = { ...user, isSuperuser: true } as RequestUser;
      const record = (id: number, batchId: string, libraryId: number) => ({
        id,
        batchId,
        fileId: id,
        bookId: id,
        libraryId,
        title: 'Flowers',
        oldRelPath: 'Flowers.epub',
        newRelPath: 'Flowers.pdf',
        status: 'renamed',
        code: null,
        renamedAt: new Date(),
        undoneAt: null,
        undoWaiting: false,
      });
      repo.historyBatches.mockResolvedValue([
        { batchId: 'own', createdAt: new Date(), requestedBy: 'mira' },
        { batchId: 'other', createdAt: new Date(), requestedBy: 'sam' },
      ]);
      repo.historyRecords.mockResolvedValue([record(1, 'own', 1), record(2, 'other', 2)]);

      const history = await service.history(manager);

      expect(repo.historyBatches).toHaveBeenCalledWith(null, 20);
      expect(history.batches.map((batch) => [batch.batchId, batch.undoable, batch.canUndo])).toEqual([
        ['own', 1, true],
        ['other', 0, false],
      ]);
    });

    it('stops offering Undo for a file whose undo was refused, but not for one that only failed', async () => {
      const row = (id: number, code: string | null) => ({
        id,
        batchId: 'own',
        fileId: id,
        bookId: id,
        libraryId: 1,
        title: 'Flowers',
        oldRelPath: 'Flowers.epub',
        newRelPath: 'Flowers.pdf',
        status: 'renamed',
        code,
        renamedAt: new Date(),
        undoneAt: null,
        undoWaiting: false,
      });
      repo.historyBatches.mockResolvedValue([{ batchId: 'own', createdAt: new Date(), requestedBy: 'mira' }]);
      repo.historyRecords.mockResolvedValue([row(1, 'file-changed'), row(2, 'error'), row(3, null)]);

      const [batch] = (await service.history(user)).batches;

      expect(batch).toMatchObject({ renamed: 3, undoable: 2, canUndo: true });
    });
  });

  describe('startUndo', () => {
    it('queues an undo run over the renamed rows of the batch', async () => {
      repo.undoableRows.mockResolvedValue([{ id: 501, libraryId: 1 }]);
      bulkRuns.create.mockResolvedValue({ id: 'undo-1' });

      expect(await service.startUndo('batch-1', user)).toEqual({ runId: 'undo-1', total: 1 });
      expect(repo.undoableRows).toHaveBeenCalledWith('batch-1', [1]);
      expect(bulkRuns.create).toHaveBeenCalledWith(
        expect.objectContaining({ subjectIds: [501], options: { direction: 'undo', libraryIds: [1] } }),
        null,
      );
      expect(repo.attachRun).toHaveBeenCalledWith([501], 'undo-1', 'undo');
    });

    it('only undoes files in libraries the account can edit, even for an account that sees every batch', async () => {
      const manager = { ...user, isSuperuser: true } as RequestUser;
      repo.undoableRows.mockResolvedValue([{ id: 501, libraryId: 1 }]);

      await service.startUndo('batch-1', manager);

      expect(repo.undoableRows).toHaveBeenCalledWith('batch-1', [1]);
    });

    it('says when nothing can be undone', async () => {
      await expect(service.startUndo('batch-1', user)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('the run', () => {
    const run = {
      id: 'run-1',
      options: { direction: 'rename', libraryIds: [1, 2] },
      total: 1,
      processed: 0,
      succeeded: 1,
      skipped: 0,
      failed: 0,
    } as unknown as BulkRunRow;

    it('waits until the boot check has settled interrupted renames', async () => {
      expect(await service.prepareRun(run, user)).toBe('busy');
      expect(gate.tryAcquireAll).not.toHaveBeenCalled();
    });

    it('leaves interrupted renames alone when their libraries are busy at boot', async () => {
      gate.tryAcquireAll.mockReturnValue(null);
      repo.inFlight.mockResolvedValue([{ id: 1, libraryId: 3 }]);

      await service.onModuleInit();

      expect(executor.recover).not.toHaveBeenCalled();
    });

    it('waits while a scan or another file operation holds one of its libraries', async () => {
      await service.onModuleInit();
      gate.tryAcquireAll.mockReturnValue(null);
      expect(await service.prepareRun(run, user)).toBe('busy');
      expect(gate.tryAcquireAll).toHaveBeenCalledWith([1, 2], 'file_extension_fix');
    });

    it('frees the files of rows a cancel never reached, tells the libraries, and lets go of the gate', async () => {
      await service.onModuleInit();
      const release = vi.fn();
      gate.tryAcquireAll.mockReturnValue(release);
      const prepared = await service.prepareRun(run, user);
      if (prepared === 'busy') throw new Error('expected a state');

      await service.finishRun(run, prepared.state, 'cancelled');

      expect(repo.closePlanned).toHaveBeenCalledWith('run-1');
      expect(bookChanges.notify).toHaveBeenCalledWith({ libraryIds: [1, 2] });
      expect(release).toHaveBeenCalledOnce();
    });

    it('counts a renamed file and passes on why one was skipped', async () => {
      repo.findRow.mockResolvedValue({ id: 501 });
      const state = { direction: 'rename' as const, editable: new Set([1]), release: vi.fn() };
      executor.execute.mockResolvedValueOnce({ outcome: 'succeeded' }).mockResolvedValueOnce({ outcome: 'skipped', code: 'target-exists' });

      expect(await service.processItem(501, state)).toEqual({ outcome: 'succeeded', stats: { renamed: 1 } });
      expect(await service.processItem(501, state)).toEqual({ outcome: 'skipped', code: 'target-exists', message: undefined });
    });

    it('settles interrupted renames at boot before any run may continue', async () => {
      repo.inFlight.mockResolvedValue([{ id: 1 }, { id: 2 }]);
      executor.recover.mockResolvedValue('committed');
      expect(service.isContinuable()).toBe(false);

      await service.onModuleInit();

      expect(executor.recover).toHaveBeenCalledTimes(2);
      expect(service.isContinuable()).toBe(true);
    });

    it('holds the libraries of interrupted renames while it settles them, so no scan sees a half-renamed file', async () => {
      const release = vi.fn();
      gate.tryAcquireAll.mockReturnValue(release);
      repo.inFlight.mockResolvedValue([
        { id: 1, libraryId: 3 },
        { id: 2, libraryId: 3 },
        { id: 3, libraryId: 4 },
      ]);
      executor.recover.mockImplementation(() => {
        expect(release).not.toHaveBeenCalled();
        return Promise.resolve('committed');
      });

      await service.onModuleInit();

      expect(gate.tryAcquireAll).toHaveBeenCalledWith([3, 4], 'file_extension_fix');
      expect(release).toHaveBeenCalledOnce();
    });
  });
});
