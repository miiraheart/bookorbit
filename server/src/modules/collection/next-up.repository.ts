import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import { workKeySql } from '../../db/book-work-key';
import * as schema from '../../db/schema';
import { collectionBooks, collections, users } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

/** Generous for a reading queue, and keeps every queue read bounded. */
export const NEXT_UP_MAX_ENTRIES = 500;

export interface NextUpEntry {
  bookId: number;
  position: number;
  workKey: string;
}

@Injectable()
export class NextUpRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async findStoredCollectionId(userId: number): Promise<number | null> {
    const [row] = await this.db
      .select({ value: sql<string | null>`${users.settings} ->> 'nextUpCollectionId'` })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const id = Number(row?.value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }

  async storeCollectionId(userId: number, collectionId: number): Promise<void> {
    await this.db
      .update(users)
      .set({ settings: sql`${users.settings} || jsonb_build_object('nextUpCollectionId', ${collectionId}::int)` })
      .where(eq(users.id, userId));
  }

  async isOwnedCollection(userId: number, collectionId: number): Promise<boolean> {
    const rows = await this.db
      .select({ id: collections.id })
      .from(collections)
      .where(and(eq(collections.id, collectionId), eq(collections.userId, userId)))
      .limit(1);
    return rows.length > 0;
  }

  async findOwnedCollectionIdByName(userId: number, name: string): Promise<number | null> {
    const [row] = await this.db
      .select({ id: collections.id })
      .from(collections)
      .where(and(eq(collections.userId, userId), eq(collections.name, name)))
      .limit(1);
    return row?.id ?? null;
  }

  /** Null when the user already owns a collection with this name. */
  async insertCollection(userId: number, name: string, icon: string): Promise<number | null> {
    const [row] = await this.db
      .insert(collections)
      .values({ userId, name, icon })
      .onConflictDoNothing({ target: [collections.userId, collections.name] })
      .returning({ id: collections.id });
    return row?.id ?? null;
  }

  async findEntries(collectionId: number): Promise<NextUpEntry[]> {
    const rows = await this.db
      .select({
        bookId: collectionBooks.bookId,
        position: collectionBooks.position,
        // Qualified by hand: a single-table select renders the bare "book_id", which the key's book_links subquery would capture.
        workKey: workKeySql(sql`${collectionBooks}.${sql.identifier('book_id')}`),
      })
      .from(collectionBooks)
      .where(eq(collectionBooks.collectionId, collectionId))
      .orderBy(collectionBooks.position, collectionBooks.bookId)
      .limit(NEXT_UP_MAX_ENTRIES);
    return rows.map((row) => ({ bookId: row.bookId, position: Number(row.position), workKey: row.workKey ?? `b${row.bookId}` }));
  }

  async findWorkKeys(bookIds: number[]): Promise<Map<number, string>> {
    if (bookIds.length === 0) return new Map();
    const ids = sql`ARRAY[${sql.join(
      bookIds.map((id) => sql`${id}`),
      sql`, `,
    )}]::int[]`;
    const result = await this.db.execute<{ book_id: number; work_key: string }>(
      sql`SELECT t.book_id, ${workKeySql(sql`t.book_id`)} AS work_key FROM unnest(${ids}) AS t(book_id)`,
    );
    return new Map(result.rows.map((row) => [Number(row.book_id), row.work_key]));
  }

  /** Every edition linked to a queued book, the queued books included. */
  async findMemberBookIds(collectionId: number): Promise<number[]> {
    const result = await this.db.execute<{ book_id: number }>(sql`
      SELECT DISTINCT coalesce(sibling.book_id, cb.book_id) AS book_id
      FROM collection_books cb
      LEFT JOIN book_links link ON link.book_id = cb.book_id
      LEFT JOIN book_links sibling ON sibling.group_id = link.group_id
      WHERE cb.collection_id = ${collectionId}
      LIMIT ${NEXT_UP_MAX_ENTRIES * 10}
    `);
    return result.rows.map((row) => Number(row.book_id));
  }

  /** Positions come from the table's sequence, so new rows land after every row already queued. */
  async appendBooks(collectionId: number, bookIds: number[]): Promise<void> {
    if (bookIds.length === 0) return;
    await this.db
      .insert(collectionBooks)
      .values(bookIds.map((bookId) => ({ collectionId, bookId })))
      .onConflictDoNothing();
  }

  /** Inserts or moves each book to the given position in one statement. */
  async placeBooks(collectionId: number, placements: { bookId: number; position: number }[]): Promise<void> {
    if (placements.length === 0) return;
    await this.db
      .insert(collectionBooks)
      .values(placements.map(({ bookId, position }) => ({ collectionId, bookId, position })))
      .onConflictDoUpdate({
        target: [collectionBooks.collectionId, collectionBooks.bookId],
        set: { position: sql`excluded.position` },
      });
  }

  async removeBooks(collectionId: number, bookIds: number[]): Promise<number> {
    if (bookIds.length === 0) return 0;
    const ids = sql.join(
      bookIds.map((id) => sql`${id}`),
      sql`, `,
    );
    const result = await this.db.execute(sql`
      DELETE FROM collection_books
      WHERE collection_id = ${collectionId}
        AND book_id IN (${ids})
    `);
    return result.rowCount ?? 0;
  }

  /** Removes every edition of the books' works from the user's queue. One statement, safe to run per status change. */
  async removeWorksForUser(userId: number, bookIds: number[]): Promise<number> {
    if (bookIds.length === 0) return 0;
    // The books that leave are kept in up_next_history, so the queue page can show and undo them.
    const result = await this.db.execute(sql`
      WITH removed AS (
        DELETE FROM collection_books cb
        USING collections c, users u
        WHERE u.id = ${userId}
          AND c.id::text = u.settings ->> 'nextUpCollectionId'
          AND c.user_id = u.id
          AND cb.collection_id = c.id
          AND ${workKeySql(sql`cb.book_id`)} IN (
            SELECT ${workKeySql(sql`finished.book_id`)} FROM unnest(${sql.param(bookIds)}::int[]) AS finished(book_id)
          )
        RETURNING cb.book_id
      )
      INSERT INTO up_next_history (user_id, book_id, finished_at)
      SELECT ${userId}, book_id, now() FROM removed
      ON CONFLICT (user_id, book_id) DO UPDATE SET finished_at = excluded.finished_at
    `);
    return result.rowCount ?? 0;
  }
}
