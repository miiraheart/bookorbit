import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { GOODREADS_OWN_SOURCE_ID } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { goodreadsReadingWrites, goodreadsSources, type GoodreadsReadingWrite, type GoodreadsReadSyncTrigger } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

/** A library copy of a book on her read shelf that the sync has not marked yet, with its status now. */
export interface ReadSyncCandidate {
  bookId: number;
  itemId: number;
  goodreadsId: string | null;
  title: string;
  goodreadsTitle: string;
  status: string | null;
  source: string | null;
  statusUpdatedAt: Date | null;
}

export interface ReadSyncOwnSource {
  id: number;
  readingStateMode: string;
  readSyncConfirmedAt: Date | null;
}

const LOG_LIMIT = 200;

@Injectable()
export class GoodreadsReadSyncRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async ownSource(userId: number): Promise<ReadSyncOwnSource | null> {
    const [row] = await this.db
      .select({
        id: goodreadsSources.id,
        readingStateMode: goodreadsSources.readingStateMode,
        readSyncConfirmedAt: goodreadsSources.readSyncConfirmedAt,
      })
      .from(goodreadsSources)
      .where(and(eq(goodreadsSources.userId, userId), eq(goodreadsSources.slug, GOODREADS_OWN_SOURCE_ID)));
    return row ?? null;
  }

  async setState(sourceId: number, mode: 'on' | 'off', confirmedAt?: Date): Promise<void> {
    await this.db
      .update(goodreadsSources)
      .set({ readingStateMode: mode, ...(confirmedAt ? { readSyncConfirmedAt: confirmedAt } : {}), updatedAt: new Date() })
      .where(eq(goodreadsSources.id, sourceId));
  }

  /**
   * Present copies, in the libraries she may see (null: all), of the books on her own read shelf, that the sync has
   * never marked and whose status is missing or "unread". Ordered by title, one row per copy.
   */
  async candidates(userId: number, libraryIds: readonly number[] | null): Promise<ReadSyncCandidate[]> {
    if (libraryIds?.length === 0) return [];
    const scope: SQL =
      libraryIds === null
        ? sql`true`
        : sql`b.library_id in (${sql.join(
            libraryIds.map((id) => sql`${id}`),
            sql`, `,
          )})`;
    const result = await this.db.execute(sql`
      select distinct on (b.id)
        b.id as book_id, i.id as item_id, i.goodreads_id, coalesce(m.title, i.title) as title, i.title as goodreads_title,
        s.status, s.source, s.updated_at as status_updated_at
      from goodreads_sources src
      join goodreads_items i on i.source_id = src.id and i.removed_at is null and 'read' = any(i.shelves)
      join goodreads_item_books l on l.item_id = i.id
      join books b on b.id = l.book_id and b.status = 'present' and ${scope}
      left join book_metadata m on m.book_id = b.id
      left join user_book_status s on s.user_id = ${userId} and s.book_id = b.id
      where src.user_id = ${userId} and src.slug = ${GOODREADS_OWN_SOURCE_ID}
        and (s.status is null or s.status = 'unread')
        and not exists (select 1 from goodreads_reading_writes w where w.user_id = ${userId} and w.book_id = b.id)
      order by b.id, i.id
    `);
    const rows = (
      result as unknown as {
        rows: {
          book_id: number;
          item_id: number;
          goodreads_id: string | null;
          title: string | null;
          goodreads_title: string | null;
          status: string | null;
          source: string | null;
          status_updated_at: string | Date | null;
        }[];
      }
    ).rows;
    return rows
      .map((row) => ({
        bookId: Number(row.book_id),
        itemId: Number(row.item_id),
        goodreadsId: row.goodreads_id,
        title: row.title ?? '',
        goodreadsTitle: row.goodreads_title ?? '',
        status: row.status,
        source: row.source,
        statusUpdatedAt: row.status_updated_at ? new Date(row.status_updated_at) : null,
      }))
      .sort((a, b) => a.title.localeCompare(b.title) || a.bookId - b.bookId);
  }

  /** The copy's status now, read again just before a write so a change she made meanwhile wins. */
  async statusNow(userId: number, bookId: number): Promise<{ status: string; source: string } | null> {
    const result = await this.db.execute(sql`select status, source from user_book_status where user_id = ${userId} and book_id = ${bookId}`);
    const row = (result as unknown as { rows: { status: string; source: string }[] }).rows[0];
    return row ?? null;
  }

  /**
   * Whether the copy's newest reading attempt is already a finished read. Marking such a copy read changes only its
   * status; passing a date then would rewrite that read's own finish date.
   */
  async latestReadFinished(userId: number, bookId: number): Promise<boolean> {
    const result = await this.db.execute(sql`
      select outcome from reading_attempts
      where user_id = ${userId} and book_id = ${bookId} and deleted_at is null
      order by coalesce(ended_on, started_on) desc nulls last, id desc
      limit 1
    `);
    const row = (result as unknown as { rows: { outcome: string | null }[] }).rows[0];
    return row?.outcome === 'completed';
  }

  /** Records one write; false when the copy was already marked (by a concurrent pass), so the caller writes nothing. */
  async claim(
    userId: number,
    candidate: ReadSyncCandidate,
    trigger: GoodreadsReadSyncTrigger,
    fromStatus: string | null,
  ): Promise<GoodreadsReadingWrite | null> {
    const [row] = await this.db
      .insert(goodreadsReadingWrites)
      .values({
        userId,
        bookId: candidate.bookId,
        itemId: candidate.itemId,
        goodreadsId: candidate.goodreadsId,
        title: candidate.title.slice(0, 500),
        trigger,
        fromStatus,
        toStatus: 'read',
      })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  /** Takes back a claim whose status write failed, so the next pass tries the copy again. */
  async release(id: number): Promise<void> {
    await this.db.delete(goodreadsReadingWrites).where(eq(goodreadsReadingWrites.id, id));
  }

  async log(userId: number): Promise<GoodreadsReadingWrite[]> {
    return await this.db
      .select()
      .from(goodreadsReadingWrites)
      .where(eq(goodreadsReadingWrites.userId, userId))
      .orderBy(desc(goodreadsReadingWrites.at), desc(goodreadsReadingWrites.id))
      .limit(LOG_LIMIT);
  }
}
