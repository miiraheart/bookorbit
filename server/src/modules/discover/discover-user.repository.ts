import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { MetadataCandidate } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { authors, bookGenres, bookMetadata, discoverBookDetails, genres, userBookStatus, userPreferences } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

/** Shelf choices live with the user's other preferences, under this category. */
export const DISCOVER_PREFERENCES_CATEGORY = 'discover';

/** A library book this user read or is reading, for the personal shelves. */
export interface LibraryRead {
  bookId: number;
  title: string | null;
  authors: string[];
  seriesName: string | null;
  seriesIndex: string | null;
  status: string;
  finishedAt: Date | null;
}

export interface StoredBookDetail {
  candidate: MetadataCandidate;
  fetchedAt: Date;
}

/** What Discover keeps per user and per book: shelf preferences, reading for the personal shelves, cached book details. */
@Injectable()
export class DiscoverUserRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async readBooks(userId: number): Promise<LibraryRead[]> {
    const rows = await this.db
      .select({
        bookId: userBookStatus.bookId,
        title: bookMetadata.title,
        seriesName: bookMetadata.seriesName,
        seriesIndex: bookMetadata.seriesIndex,
        status: userBookStatus.status,
        finishedAt: userBookStatus.finishedAt,
        authors: sql<
          string[]
        >`coalesce((select jsonb_agg(a.name order by ba.display_order) from book_authors ba join authors a on a.id = ba.author_id where ba.book_id = ${userBookStatus.bookId}), '[]'::jsonb)`,
      })
      .from(userBookStatus)
      .leftJoin(bookMetadata, eq(bookMetadata.bookId, userBookStatus.bookId))
      .where(and(eq(userBookStatus.userId, userId), inArray(userBookStatus.status, ['read', 'reading'])))
      .orderBy(desc(userBookStatus.finishedAt));
    return rows.map((row) => ({ ...row, finishedAt: row.finishedAt ? new Date(row.finishedAt) : null }));
  }

  /** A library author by exact name, ignoring case, so the sheet can open their works. */
  async authorIdByName(name: string): Promise<number | null> {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const [row] = await this.db
      .select({ id: authors.id })
      .from(authors)
      .where(sql`lower(${authors.name}) = lower(${trimmed})`)
      .orderBy(authors.id)
      .limit(1);
    return row?.id ?? null;
  }

  async preferences(userId: number): Promise<Record<string, unknown> | null> {
    const [row] = await this.db
      .select({ data: userPreferences.data })
      .from(userPreferences)
      .where(and(eq(userPreferences.userId, userId), eq(userPreferences.category, DISCOVER_PREFERENCES_CATEGORY)))
      .limit(1);
    return (row?.data as Record<string, unknown> | undefined) ?? null;
  }

  /**
   * Reads, changes and writes the user's Discover choices as one step: the row is locked until the write, so
   * two edits at once (two hides, a hide and a shelf save) each see the other's result instead of overwriting it.
   */
  async editPreferences(userId: number, edit: (data: Record<string, unknown> | null) => Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.db.transaction(async (tx) => {
      const mine = and(eq(userPreferences.userId, userId), eq(userPreferences.category, DISCOVER_PREFERENCES_CATEGORY));
      await tx.insert(userPreferences).values({ userId, category: DISCOVER_PREFERENCES_CATEGORY, data: {} }).onConflictDoNothing();
      const [row] = await tx.select({ data: userPreferences.data }).from(userPreferences).where(mine).for('update');
      const data = edit((row?.data as Record<string, unknown> | undefined) ?? null);
      await tx.update(userPreferences).set({ data, updatedAt: new Date() }).where(mine);
      return data;
    });
  }

  async bookDetail(goodreadsId: string): Promise<StoredBookDetail | null> {
    const [row] = await this.db.select().from(discoverBookDetails).where(eq(discoverBookDetails.sourceId, goodreadsId)).limit(1);
    return row ? { candidate: row.candidate as MetadataCandidate, fetchedAt: row.fetchedAt } : null;
  }

  async saveBookDetail(goodreadsId: string, candidate: MetadataCandidate, now = new Date()): Promise<void> {
    await this.db
      .insert(discoverBookDetails)
      .values({ sourceId: goodreadsId, candidate, fetchedAt: now })
      .onConflictDoUpdate({ target: discoverBookDetails.sourceId, set: { candidate, fetchedAt: now } });
  }

  /** Genre names of the books this user read or is reading, plus `extraBookIds`, one row per book and genre. */
  async readGenres(userId: number, extraBookIds: readonly number[]): Promise<{ bookId: number; genre: string }[]> {
    const read = this.db
      .select({ bookId: userBookStatus.bookId })
      .from(userBookStatus)
      .where(and(eq(userBookStatus.userId, userId), inArray(userBookStatus.status, ['read', 'reading'])));
    return this.db
      .select({ bookId: bookGenres.bookId, genre: genres.name })
      .from(bookGenres)
      .innerJoin(genres, eq(genres.id, bookGenres.genreId))
      .where(
        extraBookIds.length > 0
          ? or(inArray(bookGenres.bookId, read), inArray(bookGenres.bookId, [...extraBookIds]))
          : inArray(bookGenres.bookId, read),
      );
  }
}
