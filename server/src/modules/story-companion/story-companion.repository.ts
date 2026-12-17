import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { bookFiles, bookMetadata } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

@Injectable()
export class StoryCompanionRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async bookTitle(bookId: number): Promise<string | null> {
    const [row] = await this.db.select({ title: bookMetadata.title }).from(bookMetadata).where(eq(bookMetadata.bookId, bookId)).limit(1);
    return row?.title ?? null;
  }

  /** The formats of a book's content files. */
  async contentFormats(bookId: number): Promise<string[]> {
    const rows = await this.db
      .select({ format: bookFiles.format })
      .from(bookFiles)
      .where(and(eq(bookFiles.bookId, bookId), eq(bookFiles.role, 'content')));
    return rows.flatMap((row) => (row.format ? [row.format] : []));
  }
}
