/**
 * A book moved between libraries keeps its record, found by the inode its file kept. An unrelated new file that only
 * reuses the inode of a deleted file, as ext4 and tmpfs do at once, must not take that book over: the book, its
 * metadata and its reading data belong to the library and the file they were made for.
 */
import { rename, stat, unlink } from 'fs/promises';
import { join } from 'path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bookFiles, books } from '../src/db/schema/books';
import { createFixtureTree, dir, file, type FixtureTree } from './e2e/scanner/scanner-fixture-builder';
import {
  assertNoIntegrityViolations,
  closeScannerE2EContext,
  createScannerE2EContext,
  loadLibraryBookState,
  seedLibrary,
  triggerLibraryScan,
  waitForScanCompletion,
  type ScannerE2EContext,
} from './e2e/scanner/scanner-harness';

describe('Scanner moves found by inode (e2e)', () => {
  let ctx: ScannerE2EContext;
  const trees: FixtureTree[] = [];

  const tree = async (...entries: Parameters<typeof createFixtureTree>[0]) => {
    const made = await createFixtureTree(entries, 'scanner-e2e-inode-');
    trees.push(made);
    return made;
  };
  const scan = async (libraryId: number) => waitForScanCompletion(ctx.db, await triggerLibraryScan(ctx, libraryId));
  const bookIn = async (libraryId: number, folderPath: string) => {
    const [row] = await ctx.db.select({ id: books.id, libraryId: books.libraryId }).from(books).where(eq(books.folderPath, folderPath));
    return row && row.libraryId === libraryId ? row.id : null;
  };

  beforeAll(async () => {
    ctx = await createScannerE2EContext();
  }, 120_000);

  afterAll(async () => {
    for (const made of trees) await made.cleanup();
    if (ctx) await closeScannerE2EContext(ctx);
  });

  it("never lets a new file that reuses a deleted file's inode take over another library's book", async () => {
    const first = await tree(file('Old Book/old.epub', 'the old book\n'.repeat(400)));
    const { libraryId: firstLibrary } = await seedLibrary(ctx.db, { rootPath: first.rootPath, mode: 'book_per_folder', name: 'First' });
    await scan(firstLibrary);
    const oldBookId = await bookIn(firstLibrary, join(first.rootPath, 'Old Book'));
    expect(oldBookId).not.toBeNull();

    // The old file is deleted before its library is scanned again, so its book is not yet marked missing.
    await unlink(join(first.rootPath, 'Old Book/old.epub'));
    const second = await tree(file('New Book/new.epub', 'a different, newer book\n'.repeat(900)));
    const reused = await stat(join(second.rootPath, 'New Book/new.epub'), { bigint: true });
    // The filesystem gives the new file the deleted file's inode, as ext4 and tmpfs do.
    await ctx.db.update(bookFiles).set({ ino: reused.ino }).where(eq(bookFiles.bookId, oldBookId!));

    const { libraryId: secondLibrary } = await seedLibrary(ctx.db, { rootPath: second.rootPath, mode: 'book_per_folder', name: 'Second' });
    await scan(secondLibrary);

    const [oldBook] = await ctx.db.select({ libraryId: books.libraryId }).from(books).where(eq(books.id, oldBookId!));
    expect(oldBook!.libraryId).toBe(firstLibrary);
    const newBookId = await bookIn(secondLibrary, join(second.rootPath, 'New Book'));
    expect(newBookId).not.toBeNull();
    expect(newBookId).not.toBe(oldBookId);
    expect((await loadLibraryBookState(ctx.db, secondLibrary)).flatMap((book) => book.filePaths)).toEqual([
      join(second.rootPath, 'New Book/new.epub'),
    ]);
    await assertNoIntegrityViolations(ctx.db);
  }, 120_000);

  it('still moves a book whose folder was moved to another library, keeping its record', async () => {
    const from = await tree(file('Moved Book/moved.epub', 'a book that moves\n'.repeat(500)));
    const to = await tree(dir('incoming'));
    const { libraryId: fromLibrary } = await seedLibrary(ctx.db, { rootPath: from.rootPath, mode: 'book_per_folder', name: 'From' });
    await scan(fromLibrary);
    const bookId = await bookIn(fromLibrary, join(from.rootPath, 'Moved Book'));
    expect(bookId).not.toBeNull();

    await rename(join(from.rootPath, 'Moved Book'), join(to.rootPath, 'Moved Book'));
    const { libraryId: toLibrary } = await seedLibrary(ctx.db, { rootPath: to.rootPath, mode: 'book_per_folder', name: 'To' });
    await scan(toLibrary);

    expect(await bookIn(toLibrary, join(to.rootPath, 'Moved Book'))).toBe(bookId);
    expect((await loadLibraryBookState(ctx.db, toLibrary)).flatMap((book) => book.filePaths)).toEqual([join(to.rootPath, 'Moved Book/moved.epub')]);
    await assertNoIntegrityViolations(ctx.db);
  }, 120_000);
});
