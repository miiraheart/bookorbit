import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, notExists, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { DiscoverAwardRole, DiscoverLanguage, DiscoverShelf } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { bookGenres, discoverEntries, discoverFeeds, discoverItems, genres, userBookStatus } from '../../db/schema';
import type { FeedResult } from './discover-feeds';

type Db = NodePgDatabase<typeof schema>;

/** Every Discover item comes from Goodreads in this release. */
export const DISCOVER_SOURCE_GOODREADS = 'goodreads';

export interface StoredDiscoverItem {
  id: number;
  goodreadsId: string;
  title: string;
  authors: string[];
  coverUrl: string | null;
  description: string | null;
  avgRating: number | null;
  ratingsCount: number | null;
  publishedYear: number | null;
  language: DiscoverLanguage | null;
  firstSeenAt: Date;
}

export interface StoredDiscoverEntry {
  feedKey: string;
  shelf: DiscoverShelf;
  tab: string;
  rank: number;
  awardName: string | null;
  awardYear: number | null;
  awardRole: DiscoverAwardRole | null;
  item: StoredDiscoverItem;
}

export type StoredDiscoverFeed = typeof discoverFeeds.$inferSelect;

const entryColumns = {
  feedKey: discoverEntries.feedKey,
  shelf: discoverEntries.shelf,
  tab: discoverEntries.tab,
  rank: discoverEntries.rank,
  awardName: discoverEntries.awardName,
  awardYear: discoverEntries.awardYear,
  awardRole: discoverEntries.awardRole,
  item: {
    id: discoverItems.id,
    goodreadsId: discoverItems.sourceId,
    title: discoverItems.title,
    authors: discoverItems.authors,
    coverUrl: discoverItems.coverUrl,
    description: discoverItems.description,
    avgRating: discoverItems.avgRating,
    ratingsCount: discoverItems.ratingsCount,
    publishedYear: discoverItems.publishedYear,
    language: sql<DiscoverLanguage | null>`${discoverItems.language}`,
    firstSeenAt: discoverItems.firstSeenAt,
  },
};

@Injectable()
export class DiscoverRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Replaces one feed's entries and upserts its books in one transaction. A field this feed does not
   * carry keeps what another feed stored, and a French prize's `fr` outlives the `en` other feeds assume.
   */
  async replaceFeed(feed: FeedResult, now = new Date()): Promise<void> {
    const books = [...new Map(feed.entries.map((entry) => [entry.book.goodreadsId, entry.book])).values()];
    await this.db.transaction(async (tx) => {
      const ids = new Map<string, number>();
      if (books.length > 0) {
        const rows = await tx
          .insert(discoverItems)
          .values(
            books.map((book) => ({
              source: DISCOVER_SOURCE_GOODREADS,
              sourceId: book.goodreadsId,
              title: book.title,
              authors: book.authors,
              coverUrl: book.coverUrl,
              description: book.description,
              avgRating: book.avgRating,
              ratingsCount: book.ratingsCount,
              publishedYear: book.publishedYear,
              language: feed.language,
              updatedAt: now,
            })),
          )
          .onConflictDoUpdate({
            target: [discoverItems.source, discoverItems.sourceId],
            set: {
              title: sql`excluded.title`,
              authors: sql`case when jsonb_array_length(excluded.authors) > 0 then excluded.authors else ${discoverItems.authors} end`,
              coverUrl: sql`coalesce(excluded.cover_url, ${discoverItems.coverUrl})`,
              description: sql`coalesce(excluded.description, ${discoverItems.description})`,
              avgRating: sql`coalesce(excluded.avg_rating, ${discoverItems.avgRating})`,
              ratingsCount: sql`coalesce(excluded.ratings_count, ${discoverItems.ratingsCount})`,
              publishedYear: sql`coalesce(excluded.published_year, ${discoverItems.publishedYear})`,
              language: sql`case when ${discoverItems.language} = 'fr' then 'fr' else excluded.language end`,
              updatedAt: now,
            },
          })
          .returning({ id: discoverItems.id, sourceId: discoverItems.sourceId });
        for (const row of rows) ids.set(row.sourceId, row.id);
      }
      await tx.delete(discoverEntries).where(eq(discoverEntries.feedKey, feed.feedKey));
      if (feed.entries.length > 0) {
        await tx.insert(discoverEntries).values(
          feed.entries.map((entry) => ({
            feedKey: feed.feedKey,
            shelf: feed.shelf,
            tab: entry.tab,
            itemId: ids.get(entry.book.goodreadsId)!,
            rank: entry.rank,
            awardName: entry.award?.name ?? null,
            awardYear: entry.award?.year ?? null,
            awardRole: entry.award?.role ?? null,
          })),
        );
      }
      await this.recordSuccess(tx, feed.feedKey, books.length, now);
    });
  }

  /** A feed with no stored books of its own, such as a Choice year index. */
  async markFeedOk(feedKey: string, itemCount: number, now = new Date()): Promise<void> {
    await this.recordSuccess(this.db, feedKey, itemCount, now);
  }

  /** Keeps the feed's rows and its last success; only the attempt and the error change. */
  async markFeedFailed(feedKey: string, error: string, now = new Date()): Promise<void> {
    const lastError = error.slice(0, 500);
    await this.db
      .insert(discoverFeeds)
      .values({ feedKey, lastAttemptAt: now, lastError })
      .onConflictDoUpdate({ target: discoverFeeds.feedKey, set: { lastAttemptAt: now, lastError } });
  }

  private async recordSuccess(db: Pick<Db, 'insert'>, feedKey: string, itemCount: number, now: Date): Promise<void> {
    const values = { lastAttemptAt: now, lastSuccessAt: now, lastError: null, itemCount };
    await db
      .insert(discoverFeeds)
      .values({ feedKey, ...values })
      .onConflictDoUpdate({ target: discoverFeeds.feedKey, set: values });
  }

  async listFeeds(): Promise<StoredDiscoverFeed[]> {
    return this.db.select().from(discoverFeeds).orderBy(asc(discoverFeeds.feedKey));
  }

  async deleteFeeds(feedKeys: readonly string[]): Promise<void> {
    if (feedKeys.length === 0) return;
    await this.db.transaction(async (tx) => {
      await tx.delete(discoverEntries).where(inArray(discoverEntries.feedKey, [...feedKeys]));
      await tx.delete(discoverFeeds).where(inArray(discoverFeeds.feedKey, [...feedKeys]));
    });
  }

  /** Books no feed lists any more. */
  async deleteOrphanItems(): Promise<number> {
    const rows = await this.db
      .delete(discoverItems)
      .where(
        notExists(
          this.db
            .select({ one: sql`1` })
            .from(discoverEntries)
            .where(eq(discoverEntries.itemId, discoverItems.id)),
        ),
      )
      .returning({ id: discoverItems.id });
    return rows.length;
  }

  /** The entries of one tab, or of every tab when `tab` is null, with their books. */
  async entries(tab: string | null): Promise<StoredDiscoverEntry[]> {
    const rows = await this.db
      .select(entryColumns)
      .from(discoverEntries)
      .innerJoin(discoverItems, eq(discoverItems.id, discoverEntries.itemId))
      .where(tab === null ? undefined : eq(discoverEntries.tab, tab))
      .orderBy(asc(discoverEntries.rank), asc(discoverEntries.feedKey), asc(discoverEntries.id));
    return rows as StoredDiscoverEntry[];
  }

  /** Every entry of these books, in any tab, for the "also" line on a card. */
  async entriesOfItems(itemIds: readonly number[]): Promise<StoredDiscoverEntry[]> {
    if (itemIds.length === 0) return [];
    const rows = await this.db
      .select(entryColumns)
      .from(discoverEntries)
      .innerJoin(discoverItems, eq(discoverItems.id, discoverEntries.itemId))
      .where(inArray(discoverEntries.itemId, [...itemIds]))
      .orderBy(asc(discoverEntries.rank), asc(discoverEntries.id));
    return rows as StoredDiscoverEntry[];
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
