/**
 * Renaming files named `.epub` that hold a PDF to their real extension, end to end: a real
 * Postgres, a real scan, the real bulk-run dispatcher and real files.
 *
 * Covers: the EPUB reader's refusal code, the preview, the manifest written before the rename,
 * the book record kept (same book and file ids, progress, collection), a full scan after the
 * rename keeping the book, the undo, another account kept out of the history and the undo, the order
 * of the preview, a name already taken, and another account's files.
 */

import { randomUUID } from 'crypto';
import { copyFile, readdir, rename } from 'fs/promises';
import { join } from 'path';

import { and, eq } from 'drizzle-orm';

import type { BookFileExtensionHistory, BookFileExtensionPreview, BookFileExtensionRunStarted } from '@bookorbit/types';
import { Permission } from '@bookorbit/types';

import { bookFileExtensionRenames, bookFiles, books, bulkRuns, collectionBooks, collections, readingProgress, users } from '../src/db/schema';
import { createPdfFixture } from './e2e/metadata-write/metadata-write-fixture-builder';
import {
  authHeader,
  closeMetadataWriteE2EContext,
  createLibraryWithFolder,
  createMetadataWriteE2EContext,
  createUserAndLogin,
  triggerAndWaitForLibraryScan,
  type CreatedLibrary,
  type MetadataWriteE2EContext,
} from './e2e/metadata-write/metadata-write-harness';

const SCENARIO_TIMEOUT_MS = 120_000;

describe('Rename files to their real extension (e2e)', () => {
  let ctx: MetadataWriteE2EContext;
  let adminId: number;

  beforeAll(async () => {
    ctx = await createMetadataWriteE2EContext();
    const [admin] = await ctx.db.select({ id: users.id }).from(users).where(eq(users.isSuperuser, true)).limit(1);
    adminId = admin!.id;
  }, SCENARIO_TIMEOUT_MS);

  afterAll(async () => {
    await closeMetadataWriteE2EContext(ctx);
  });

  async function waitFor(check: () => unknown, timeoutMs = 20_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      try {
        await check();
        return;
      } catch (error) {
        if (Date.now() > deadline) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  }

  async function runStatus(runId: string): Promise<string> {
    const [row] = await ctx.db.select({ status: bulkRuns.status }).from(bulkRuns).where(eq(bulkRuns.id, runId));
    return row!.status;
  }

  /** A PDF saved under an `.epub` name, scanned in as the scanner sees it: an EPUB with a pdf content problem. */
  async function seedPdfNamedEpub(library: CreatedLibrary, name: string) {
    const pdfPath = await createPdfFixture(library.folderPath, `${name}.pdf`, name);
    await rename(pdfPath, join(library.folderPath, `${name}.epub`));
    await triggerAndWaitForLibraryScan(ctx, library.libraryId);
    const [file] = await ctx.db
      .select({
        id: bookFiles.id,
        bookId: bookFiles.bookId,
        format: bookFiles.format,
        contentProblem: bookFiles.contentProblem,
        absolutePath: bookFiles.absolutePath,
      })
      .from(bookFiles)
      .innerJoin(books, eq(books.id, bookFiles.bookId))
      .where(and(eq(books.libraryId, library.libraryId), eq(bookFiles.relPath, `${name}.epub`)));
    expect(file).toBeDefined();
    return file!;
  }

  function get<T>(url: string, token = ctx.adminToken): Promise<{ status: number; body: T }> {
    return ctx.app
      .inject({ method: 'GET', url, headers: authHeader(token) })
      .then((response) => ({ status: response.statusCode, body: response.json() as T }));
  }

  function post<T>(url: string, payload?: object, token = ctx.adminToken): Promise<{ status: number; body: T }> {
    return ctx.app
      .inject({ method: 'POST', url, headers: authHeader(token), ...(payload ? { payload } : {}) })
      .then((response) => ({ status: response.statusCode, body: response.json() as T }));
  }

  it(
    'renames a PDF named .epub to .pdf, keeps the book, survives a full scan, and undoes',
    async () => {
      const library = await createLibraryWithFolder(ctx, { name: `ext-${randomUUID()}`, mode: 'book_per_folder' });
      const file = await seedPdfNamedEpub(library, 'Drawing Flowers');
      expect(file.format).toBe('epub');
      expect(file.contentProblem).toBe('pdf');

      const info = await get<{ errorCode?: string; errorMeta?: { realFormat?: string } }>(`/api/v1/epub/${file.bookId}/info?fileId=${file.id}`);
      expect(info.status).toBe(409);
      expect(info.body.errorCode).toBe('BOOK_FILE_WRONG_FORMAT');
      expect(info.body.errorMeta?.realFormat).toBe('pdf');

      await ctx.db.insert(readingProgress).values({ bookFileId: file.id, userId: adminId, percentage: 0.4, pageNumber: 3 });
      const [collection] = await ctx.db
        .insert(collections)
        .values({ userId: adminId, name: `kept-${randomUUID()}` })
        .returning({ id: collections.id });
      await ctx.db.insert(collectionBooks).values({ collectionId: collection!.id, bookId: file.bookId });

      const preview = await get<BookFileExtensionPreview>('/api/v1/book-files/extension-fixes/preview');
      expect(preview.status).toBe(200);
      const item = preview.body.items.find((entry) => entry.fileId === file.id);
      expect(item).toMatchObject({ status: 'ready', currentRelPath: 'Drawing Flowers.epub', newRelPath: 'Drawing Flowers.pdf', newFormat: 'pdf' });

      const started = await post<BookFileExtensionRunStarted>('/api/v1/book-files/extension-fixes/runs', { fileIds: [file.id] });
      expect(started.status).toBe(201);
      expect(started.body.total).toBe(1);
      await waitFor(async () => expect(await runStatus(started.body.runId)).toBe('completed'));

      const [manifest] = await ctx.db.select().from(bookFileExtensionRenames).where(eq(bookFileExtensionRenames.bookFileId, file.id));
      expect(manifest).toMatchObject({ status: 'renamed', runId: started.body.runId, oldFormat: 'epub', newFormat: 'pdf', oldContentProblem: 'pdf' });

      expect(await readdir(library.folderPath)).toEqual(['Drawing Flowers.pdf']);
      const [renamed] = await ctx.db.select().from(bookFiles).where(eq(bookFiles.id, file.id));
      expect(renamed).toMatchObject({ bookId: file.bookId, format: 'pdf', contentProblem: null, relPath: 'Drawing Flowers.pdf' });
      const [book] = await ctx.db.select().from(books).where(eq(books.id, file.bookId));
      expect(book).toMatchObject({ status: 'present', folderPath: join(library.folderPath, 'Drawing Flowers.pdf') });

      await triggerAndWaitForLibraryScan(ctx, library.libraryId);
      const afterScan = await ctx.db
        .select({ bookId: books.id, fileId: bookFiles.id, status: books.status })
        .from(books)
        .innerJoin(bookFiles, eq(bookFiles.bookId, books.id))
        .where(eq(books.libraryId, library.libraryId));
      expect(afterScan).toEqual([{ bookId: file.bookId, fileId: file.id, status: 'present' }]);
      const [progress] = await ctx.db.select().from(readingProgress).where(eq(readingProgress.bookFileId, file.id));
      expect(progress).toMatchObject({ userId: adminId, pageNumber: 3 });
      expect(await ctx.db.select().from(collectionBooks).where(eq(collectionBooks.collectionId, collection!.id))).toHaveLength(1);

      const history = await get<BookFileExtensionHistory>('/api/v1/book-files/extension-fixes/history');
      const batch = history.body.batches.find((entry) => entry.batchId === manifest!.batchId);
      expect(batch).toMatchObject({ renamed: 1, undone: 0, canUndo: true });

      const stranger = await createUserAndLogin(ctx, { permissions: [Permission.ManageLibraries] });
      const strangerHistory = await get<BookFileExtensionHistory>('/api/v1/book-files/extension-fixes/history', stranger.accessToken);
      expect(strangerHistory.body.batches.some((entry) => entry.batchId === manifest!.batchId)).toBe(false);
      const strangerUndo = await post(`/api/v1/book-files/extension-fixes/batches/${manifest!.batchId}/undo`, undefined, stranger.accessToken);
      expect(strangerUndo.status).toBe(404);
      expect(await readdir(library.folderPath)).toEqual(['Drawing Flowers.pdf']);

      const undo = await post<BookFileExtensionRunStarted>(`/api/v1/book-files/extension-fixes/batches/${manifest!.batchId}/undo`);
      expect(undo.status).toBe(201);
      await waitFor(async () => expect(await runStatus(undo.body.runId)).toBe('completed'));
      expect(await readdir(library.folderPath)).toEqual(['Drawing Flowers.epub']);
      const [restored] = await ctx.db.select().from(bookFiles).where(eq(bookFiles.id, file.id));
      expect(restored).toMatchObject({ bookId: file.bookId, format: 'epub', contentProblem: 'pdf' });
      const [undone] = await ctx.db.select().from(bookFileExtensionRenames).where(eq(bookFileExtensionRenames.id, manifest!.id));
      expect(undone).toMatchObject({ status: 'undone', undoRunId: undo.body.runId });
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    'frees a file whose planned rename belongs to a run that was dismissed after a stop',
    async () => {
      const library = await createLibraryWithFolder(ctx, { name: `ext-stale-${randomUUID()}`, mode: 'book_per_folder' });
      const file = await seedPdfNamedEpub(library, 'Stale Plan');
      const [run] = await ctx.db
        .insert(bulkRuns)
        .values({
          kind: 'book-file-extension',
          requestedBy: adminId,
          credentialKind: 'session',
          status: 'interrupted',
          dismissedAt: new Date(),
          finishedAt: new Date(),
        })
        .returning({ id: bulkRuns.id });
      const [stale] = await ctx.db
        .insert(bookFileExtensionRenames)
        .values({
          batchId: randomUUID(),
          runId: run!.id,
          bookFileId: file.id,
          bookId: file.bookId,
          libraryId: library.libraryId,
          oldAbsolutePath: file.absolutePath,
          newAbsolutePath: file.absolutePath.replace(/\.epub$/, '.pdf'),
          oldRelPath: 'Stale Plan.epub',
          newRelPath: 'Stale Plan.pdf',
          oldFormat: 'epub',
          newFormat: 'pdf',
          oldContentProblem: 'pdf',
        })
        .returning({ id: bookFileExtensionRenames.id });

      const preview = await get<BookFileExtensionPreview>('/api/v1/book-files/extension-fixes/preview');
      expect(preview.body.items.find((entry) => entry.fileId === file.id)?.status).toBe('ready');

      const started = await post<BookFileExtensionRunStarted>('/api/v1/book-files/extension-fixes/runs', { fileIds: [file.id] });
      expect(started.status).toBe(201);
      await waitFor(async () => expect(await runStatus(started.body.runId)).toBe('completed'));
      const [released] = await ctx.db.select().from(bookFileExtensionRenames).where(eq(bookFileExtensionRenames.id, stale!.id));
      expect(released).toMatchObject({ status: 'skipped', code: 'not-renamed' });
      expect(await readdir(library.folderPath)).toEqual(['Stale Plan.pdf']);
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    'lists the files a rename can fix before older files no rename can fix',
    async () => {
      const cutLibrary = await createLibraryWithFolder(ctx, { name: `ext-cut-${randomUUID()}`, mode: 'book_per_folder' });
      const cut = await seedPdfNamedEpub(cutLibrary, 'Cut Short');
      await ctx.db.update(bookFiles).set({ contentProblem: 'cut-off' }).where(eq(bookFiles.id, cut.id));
      const pdfLibrary = await createLibraryWithFolder(ctx, { name: `ext-fixable-${randomUUID()}`, mode: 'book_per_folder' });
      const pdf = await seedPdfNamedEpub(pdfLibrary, 'Fixable');
      expect(pdf.id).toBeGreaterThan(cut.id);

      const preview = await get<BookFileExtensionPreview>('/api/v1/book-files/extension-fixes/preview');
      const ids = preview.body.items.map((entry) => entry.fileId);
      expect(ids).toContain(cut.id);
      expect(ids.indexOf(pdf.id)).toBeGreaterThanOrEqual(0);
      expect(ids.indexOf(pdf.id)).toBeLessThan(ids.indexOf(cut.id));
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    'shows a taken name in the preview and never renames onto it',
    async () => {
      const library = await createLibraryWithFolder(ctx, { name: `ext-taken-${randomUUID()}`, mode: 'book_per_folder' });
      const file = await seedPdfNamedEpub(library, 'Charlotte');
      await copyFile(file.absolutePath, join(library.folderPath, 'charlotte.PDF'));

      const preview = await get<BookFileExtensionPreview>('/api/v1/book-files/extension-fixes/preview');
      expect(preview.body.items.find((entry) => entry.fileId === file.id)?.status).toBe('target-exists');

      const started = await post<{ message: string }>('/api/v1/book-files/extension-fixes/runs', { fileIds: [file.id] });
      expect(started.status).toBe(409);
      expect((await readdir(library.folderPath)).sort()).toEqual(['Charlotte.epub', 'charlotte.PDF']);
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    'keeps the files of libraries an account cannot edit out of its preview and its runs',
    async () => {
      const library = await createLibraryWithFolder(ctx, { name: `ext-private-${randomUUID()}`, mode: 'book_per_folder' });
      const file = await seedPdfNamedEpub(library, 'Private Notes');
      const other = await createUserAndLogin(ctx, { permissions: [Permission.ManageLibraries] });

      const preview = await get<BookFileExtensionPreview>('/api/v1/book-files/extension-fixes/preview', other.accessToken);
      expect(preview.status).toBe(200);
      expect(preview.body.items.some((entry) => entry.fileId === file.id)).toBe(false);

      const started = await post<{ message: string }>('/api/v1/book-files/extension-fixes/runs', { fileIds: [file.id] }, other.accessToken);
      expect(started.status).toBe(409);

      const reader = await createUserAndLogin(ctx, { permissions: [] });
      expect((await get('/api/v1/book-files/extension-fixes/preview', reader.accessToken)).status).toBe(403);
    },
    SCENARIO_TIMEOUT_MS,
  );
});
