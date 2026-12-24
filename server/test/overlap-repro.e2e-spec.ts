import { randomUUID } from 'crypto';

import { inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { books, bookFiles } from '../src/db/schema/books';
import { bookSeries, bookSeriesMemberships } from '../src/db/schema/series';
import { ScannerService } from '../src/modules/scanner/scanner.service';
import { createFixtureTree, file, type FixtureTree } from './e2e/scanner/scanner-fixture-builder';
import {
  assertNoIntegrityViolations,
  closeScannerE2EContext,
  createScannerE2EContext,
  seedLibrary,
  triggerLibraryScan,
  waitForScanCompletion,
  type ScannerE2EContext,
} from './e2e/scanner/scanner-harness';

// Issue 1094: two libraries whose folders point at the same filesystem path. Fixed: this checks it stays fixed.
//   Library "Global" -> /biblioteca/user1
//   Library "User1"  -> /biblioteca/user1
const BOOK_ONE = 'Ready Player One/Ready Player One.epub';
const BOOK_TWO = 'Ready Player Two/Ready Player Two.epub';

interface BookRow {
  id: number;
  libraryId: number;
  folderPath: string;
  status: string;
  primaryFileId: number | null;
  fileCount: number;
  primaryFileOwnedBy: number | null;
}

describe('issue 1094 - overlapping library paths stay fixed', () => {
  let ctx: ScannerE2EContext;
  let tree: FixtureTree;
  let globalLibraryId: number;
  let userLibraryId: number;

  const scan = async (libraryId: number) => {
    const jobId = await triggerLibraryScan(ctx, libraryId);
    await waitForScanCompletion(ctx.db, jobId);
  };

  const loadBooks = async (): Promise<BookRow[]> => {
    const rows = await ctx.db
      .select({
        id: books.id,
        libraryId: books.libraryId,
        folderPath: books.folderPath,
        status: books.status,
        primaryFileId: books.primaryFileId,
      })
      .from(books)
      .where(inArray(books.libraryId, [globalLibraryId, userLibraryId]))
      .orderBy(books.libraryId, books.folderPath);

    const fileRows = await ctx.db.select({ id: bookFiles.id, bookId: bookFiles.bookId }).from(bookFiles);
    const ownerOfFile = new Map(fileRows.map((f) => [f.id, f.bookId]));
    const ownFileCount = new Map<number, number>();
    for (const f of fileRows) ownFileCount.set(f.bookId, (ownFileCount.get(f.bookId) ?? 0) + 1);

    return rows.map((row) => ({
      ...row,
      fileCount: ownFileCount.get(row.id) ?? 0,
      primaryFileOwnedBy: row.primaryFileId == null ? null : (ownerOfFile.get(row.primaryFileId) ?? null),
    }));
  };

  const label = (row: BookRow) =>
    `library=${(row.libraryId === globalLibraryId ? 'Global' : 'User1').padEnd(6)} book=${String(row.id).padEnd(2)} ` +
    `folder="${row.folderPath.split('/').pop()}" status=${row.status} ownFiles=${row.fileCount} ` +
    `primaryFileId=${row.primaryFileId ?? 'null'} thatFileBelongsToBook=${row.primaryFileOwnedBy ?? 'null'} ` +
    `readable=${row.fileCount > 0 ? 'yes' : 'NO'}`;

  beforeAll(async () => {
    ctx = await createScannerE2EContext();
  }, 120_000);

  // Each case gets its own folder and its own pair of libraries, scanned Global first, then User1.
  beforeEach(async () => {
    tree = await createFixtureTree([file(BOOK_ONE), file(BOOK_TWO)], 'issue-1094-');
    const run = randomUUID().slice(0, 8);

    // Both libraries are given the exact same root path, as described in the report. Global's folder is made first.
    ({ libraryId: globalLibraryId } = await seedLibrary(ctx.db, { rootPath: tree.rootPath, mode: 'book_per_folder', name: `Global ${run}` }));
    ({ libraryId: userLibraryId } = await seedLibrary(ctx.db, { rootPath: tree.rootPath, mode: 'book_per_folder', name: `User1 ${run}` }));
    await scan(globalLibraryId);
    await scan(userLibraryId);
  }, 120_000);

  afterEach(async () => {
    await tree?.cleanup();
  });

  afterAll(async () => {
    if (ctx) await closeScannerE2EContext(ctx);
  });

  /**
   * One record per physical book, each holding its own file, and nothing the integrity checker objects to. Of two
   * folders on one path the older one owns it (scanner/lib/library-roots.ts), so both books stay in Global.
   */
  const expectOneReadableRecordPerBookInGlobal = async (when: string) => {
    const rows = await loadBooks();
    console.log(`\n--- ${when} ---`);
    for (const row of rows) console.log('  ' + label(row));
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.fileCount === 1 && row.status === 'present' && row.primaryFileOwnedBy === row.id)).toBe(true);
    expect(new Set(rows.map((row) => row.folderPath.split('/').pop()))).toEqual(new Set(['Ready Player One', 'Ready Player Two']));
    expect(rows.map((row) => row.libraryId)).toEqual([globalLibraryId, globalLibraryId]);
    await assertNoIntegrityViolations(ctx.db);
    return rows;
  };

  // The fork refuses overlapping library folders, and a scan leaves a path another library folder owns to it. These
  // libraries are written straight into the database, as they were before the refusal existed.
  it('scans both libraries without a second, file-less record for any book', async () => {
    await expectOneReadableRecordPerBookInGlobal('after scanning Global, then User1');
  }, 120_000);

  it('keeps the same records in Global through a forced full rescan of either library', async () => {
    const scanner = ctx.app.get(ScannerService);
    const bookIds = (await expectOneReadableRecordPerBookInGlobal('before the forced rescans')).map((row) => row.id);
    for (const libraryId of [globalLibraryId, userLibraryId]) {
      const { jobId } = await scanner.startScan(libraryId, 'manual', true);
      await waitForScanCompletion(ctx.db, jobId);
      const rows = await expectOneReadableRecordPerBookInGlobal(
        `after a forced full rescan of ${libraryId === globalLibraryId ? 'Global' : 'User1'}`,
      );
      expect(rows.map((row) => row.id)).toEqual(bookIds);
    }
  }, 120_000);

  it('counts each book once in the series view and the books list', async () => {
    const rows = await loadBooks();
    const [series] = await ctx.db
      .insert(bookSeries)
      .values({ name: 'Ready Player', normalizedName: 'ready player', expectedBookCount: 2 })
      .returning();
    // Metadata extraction is mocked out in the e2e harness, so series membership is written directly.
    await ctx.db
      .insert(bookSeriesMemberships)
      .values(rows.map((row) => ({ bookId: row.id, seriesId: series.id, seriesIndex: row.folderPath.includes('Two') ? '2' : '1' })));

    const seriesBooks = (
      await ctx.app.inject({ method: 'GET', url: `/api/v1/series/${series.id}/books`, headers: { authorization: `Bearer ${ctx.adminToken}` } })
    ).json();
    expect(seriesBooks.items).toHaveLength(2);
    expect(seriesBooks.items.every((book: { files: unknown[] }) => book.files.length > 0)).toBe(true);
    expect(seriesBooks.seriesInfo.bookCount).toBe(2);

    const listed = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/books/query',
      headers: { authorization: `Bearer ${ctx.adminToken}` },
      payload: { page: 0, size: 50 },
    });
    const ids = new Set(rows.map((row) => row.id));
    const ours = listed.json().items.filter((book: { id: number }) => ids.has(book.id));
    expect(ours).toHaveLength(2);
    expect(ours.every((book: { files: unknown[] }) => book.files.length > 0)).toBe(true);
  }, 120_000);
});
