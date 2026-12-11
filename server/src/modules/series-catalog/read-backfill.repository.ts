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

  /** Sets what the shelf says, marked as set by hand so reading progress never lowers it again. */
  async setStatus(userId: number, bookId: number, status: 'read' | 'reading', finishedAt: Date | null): Promise<void> {
    const values = { status, source: 'manual' as const, finishedAt: status === 'read' ? finishedAt : null };
    await this.db
      .insert(schema.userBookStatus)
      .values({ userId, bookId, ...values })
      .onConflictDoUpdate({ target: [schema.userBookStatus.userId, schema.userBookStatus.bookId], set: values });
  }

  /** Back to unread, by hand. */
  async setUnread(userId: number, bookId: number): Promise<void> {
    const values = { status: 'unread' as const, source: 'manual' as const, startedAt: null, finishedAt: null };
    await this.db
      .insert(schema.userBookStatus)
      .values({ userId, bookId, ...values })
      .onConflictDoUpdate({ target: [schema.userBookStatus.userId, schema.userBookStatus.bookId], set: values });
  }
}
