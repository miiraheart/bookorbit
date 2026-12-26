import { and, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { selectMovedPrimary } from '../common/utils/primary-file-selection.utils';
import { bookFiles, books, libraries } from './schema';
import type * as schema from './schema';

type Tx = Parameters<Parameters<NodePgDatabase<typeof schema>['transaction']>[0]>[0];

/**
 * Re-picks a book's primary file by the library it belongs to (`selectMovedPrimary`), after its
 * library or its files changed. When nothing can be picked, the current primary stays only while it
 * is still one of the book's files: a primary that went to another book would open that book's file.
 */
export async function reselectPrimaryFile(tx: Tx, bookId: number): Promise<void> {
  const [book] = await tx
    .select({ primaryFileId: books.primaryFileId, formatPriority: libraries.formatPriority, allowedFormats: libraries.allowedFormats })
    .from(books)
    .innerJoin(libraries, eq(libraries.id, books.libraryId))
    .where(eq(books.id, bookId))
    .limit(1);
  if (!book) return;
  const files = await tx
    .select({
      id: bookFiles.id,
      role: bookFiles.role,
      format: bookFiles.format,
      sizeBytes: bookFiles.sizeBytes,
      sortOrder: bookFiles.sortOrder,
      mediaOverlayAvailable: bookFiles.mediaOverlayAvailable,
    })
    .from(bookFiles)
    .where(eq(bookFiles.bookId, bookId));
  const stillOwned = files.some((file) => file.id === book.primaryFileId);
  const next = selectMovedPrimary(files, book.primaryFileId, book)?.id ?? (stillOwned ? book.primaryFileId : null);
  await tx
    .update(books)
    .set({ primaryFileId: next })
    .where(and(eq(books.id, bookId), sql`${books.primaryFileId} IS DISTINCT FROM ${next}::int`));
}
