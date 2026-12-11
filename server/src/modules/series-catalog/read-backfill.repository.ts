import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, or } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export interface LibraryBookRef {
  bookId: number;
  title: string | null;
  goodreadsId: string | null;
  isbn13: string | null;
}

@Injectable()
export class ReadBackfillRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Library books carrying any of these Goodreads ids or ISBNs, or being one of these books. */
  async findBooks(goodreadsIds: string[], isbns: string[], bookIds: number[]): Promise<LibraryBookRef[]> {
    const conditions = [
      goodreadsIds.length ? inArray(schema.bookMetadata.goodreadsId, goodreadsIds) : undefined,
      isbns.length ? inArray(schema.bookMetadata.isbn13, isbns) : undefined,
      bookIds.length ? inArray(schema.bookMetadata.bookId, bookIds) : undefined,
    ].filter((condition) => condition !== undefined);
    if (conditions.length === 0) return [];
    return this.db
      .select({
        bookId: schema.bookMetadata.bookId,
        title: schema.bookMetadata.title,
        goodreadsId: schema.bookMetadata.goodreadsId,
        isbn13: schema.bookMetadata.isbn13,
      })
      .from(schema.bookMetadata)
      .where(or(...conditions));
  }

  async statuses(userId: number, bookIds: number[]): Promise<Map<number, { status: string; source: string }>> {
    if (bookIds.length === 0) return new Map();
    const rows = await this.db
      .select({ bookId: schema.userBookStatus.bookId, status: schema.userBookStatus.status, source: schema.userBookStatus.source })
      .from(schema.userBookStatus)
      .where(and(eq(schema.userBookStatus.userId, userId), inArray(schema.userBookStatus.bookId, bookIds)));
    return new Map(rows.map((row) => [row.bookId, { status: row.status, source: row.source }]));
  }
}
