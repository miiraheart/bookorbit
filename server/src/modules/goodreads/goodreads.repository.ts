import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { GOODREADS_OWN_SOURCE_ID } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { goodreadsItemBooks, goodreadsItems, goodreadsSources } from '../../db/schema';
import { listedItem as active } from './goodreads-items.repository';

type Db = NodePgDatabase<typeof schema>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export type GoodreadsSourceRow = typeof goodreadsSources.$inferSelect;

/** A book of one push, as the sync job reads it, with its library copies already checked. */
export interface IncomingItem {
  key: string;
  goodreadsId: string | null;
  title: string;
  authors: string[];
  rating: number | null;
  isbn13: string | null;
  coverUrl: string | null;
  readAt: string | null;
  shelves: string[];
  bookIds: number[];
}

/** A user's Goodreads sources, and the writes to them and their books. Every query names the user or a source already read with its owner. */
@Injectable()
export class GoodreadsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  sources(userId: number): Promise<GoodreadsSourceRow[]> {
    return this.db
      .select()
      .from(goodreadsSources)
      .where(eq(goodreadsSources.userId, userId))
      .orderBy(desc(goodreadsSources.own), asc(goodreadsSources.id));
  }

  /** Accounts with at least one enabled source the app reads, for the scheduled passes. */
  async usersWithAppSources(): Promise<number[]> {
    const rows = await this.db
      .selectDistinct({ userId: goodreadsSources.userId })
      .from(goodreadsSources)
      .where(and(eq(goodreadsSources.syncEngine, 'app'), eq(goodreadsSources.enabled, true)))
      .orderBy(asc(goodreadsSources.userId));
    return rows.map((row) => row.userId);
  }

  async source(userId: number, slug: string): Promise<GoodreadsSourceRow | null> {
    const [row] = await this.db
      .select()
      .from(goodreadsSources)
      .where(and(eq(goodreadsSources.userId, userId), eq(goodreadsSources.slug, slug)))
      .limit(1);
    return row ?? null;
  }

  /** Her own source exists from the first write on; reads before that show it without storing it. */
  async ensureOwnSource(userId: number, tx: Db | Tx = this.db): Promise<GoodreadsSourceRow> {
    await tx
      .insert(goodreadsSources)
      .values({ userId, slug: GOODREADS_OWN_SOURCE_ID, kind: 'user', name: 'My shelves', own: true, readingStateMode: 'on' })
      .onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(goodreadsSources)
      .where(and(eq(goodreadsSources.userId, userId), eq(goodreadsSources.own, true)))
      .limit(1);
    return row!;
  }

  /** The ids among these that are present books in libraries the user may see (null: every library). */
  async presentBookIds(bookIds: readonly number[], libraryIds: readonly number[] | null): Promise<Set<number>> {
    if (bookIds.length === 0 || libraryIds?.length === 0) return new Set();
    const rows = await this.db
      .select({ id: schema.books.id })
      .from(schema.books)
      .where(
        and(
          inArray(schema.books.id, [...bookIds]),
          eq(schema.books.status, 'present'),
          libraryIds === null ? undefined : inArray(schema.books.libraryId, [...libraryIds]),
        ),
      );
    return new Set(rows.map((row) => row.id));
  }

  /** The number of listed books of a source, read under the source's row lock by `replaceSource`. */
  private async activeCount(tx: Tx, sourceId: number): Promise<number> {
    const [row] = await tx
      .select({ total: count() })
      .from(goodreadsItems)
      .where(and(eq(goodreadsItems.sourceId, sourceId), active));
    return row?.total ?? 0;
  }

  /**
   * One source's books replaced in one transaction, under the source's row lock: new books inserted,
   * listed ones updated, absent ones marked removed (their first-seen time kept for when they return),
   * and their library copies replaced. `decide` sees the count before the push and may refuse it.
   */
  async replaceSource(
    sourceId: number,
    userId: number,
    items: readonly IncomingItem[],
    now: Date,
    decide: (activeBefore: number) => 'accept' | 'refuse',
    sourceUpdate: Partial<typeof goodreadsSources.$inferInsert>,
  ): Promise<'accepted' | 'refused'> {
    return this.db.transaction(async (tx) => {
      const [source] = await tx.select().from(goodreadsSources).where(eq(goodreadsSources.id, sourceId)).for('update');
      if (!source) return 'refused';
      if (decide(await this.activeCount(tx, sourceId)) === 'refuse') {
        await tx
          .update(goodreadsSources)
          .set({ lastErrorCode: 'parse_suspect', lastErrorAt: now, updatedAt: now })
          .where(eq(goodreadsSources.id, sourceId));
        return 'refused';
      }
      const keys = items.map((item) => item.key);
      if (items.length > 0) {
        const rows = await tx
          .insert(goodreadsItems)
          .values(
            items.map((item) => ({
              sourceId,
              userId,
              itemKey: item.key,
              goodreadsId: item.goodreadsId,
              title: item.title,
              authors: item.authors,
              searchText: `${item.title} ${item.authors.join(' ')}`.trim(),
              rating: item.rating,
              isbn13: item.isbn13,
              coverUrl: item.coverUrl,
              readAt: item.readAt,
              shelves: item.shelves,
              firstSeenAt: now,
              lastSeenAt: now,
            })),
          )
          .onConflictDoUpdate({
            target: [goodreadsItems.sourceId, goodreadsItems.itemKey],
            set: {
              goodreadsId: sql`excluded.goodreads_id`,
              title: sql`excluded.title`,
              authors: sql`excluded.authors`,
              searchText: sql`excluded.search_text`,
              rating: sql`excluded.rating`,
              isbn13: sql`excluded.isbn13`,
              coverUrl: sql`excluded.cover_url`,
              readAt: sql`excluded.read_at`,
              shelves: sql`excluded.shelves`,
              lastSeenAt: sql`excluded.last_seen_at`,
              removedAt: null,
            },
          })
          .returning({ id: goodreadsItems.id, key: goodreadsItems.itemKey });
        const ids = new Map(rows.map((row) => [row.key, row.id]));
        await tx.delete(goodreadsItemBooks).where(inArray(goodreadsItemBooks.itemId, [...ids.values()]));
        const links = items.flatMap((item) => item.bookIds.map((bookId) => ({ itemId: ids.get(item.key)!, bookId })));
        if (links.length > 0) await tx.insert(goodreadsItemBooks).values(links).onConflictDoNothing();
      }
      await tx
        .update(goodreadsItems)
        .set({ removedAt: now })
        .where(
          and(eq(goodreadsItems.sourceId, sourceId), active, keys.length > 0 ? sql`${goodreadsItems.itemKey} <> all(${keys}::text[])` : undefined),
        );
      await tx
        .update(goodreadsSources)
        .set({
          ...sourceUpdate,
          baselineAt: source.baselineAt ?? (items.length > 0 ? now : null),
          previousSyncedAt: source.lastSyncedAt,
          lastSyncedAt: now,
          updatedAt: now,
        })
        .where(eq(goodreadsSources.id, sourceId));
      return 'accepted';
    });
  }

  async updateSource(sourceId: number, update: Partial<typeof goodreadsSources.$inferInsert>): Promise<void> {
    await this.db
      .update(goodreadsSources)
      .set({ ...update, updatedAt: new Date() })
      .where(eq(goodreadsSources.id, sourceId));
  }

  /** The name Goodreads gives a source, unless the user renamed it. */
  async adoptName(sourceId: number, name: string): Promise<void> {
    await this.db
      .update(goodreadsSources)
      .set({ name, updatedAt: new Date() })
      .where(and(eq(goodreadsSources.id, sourceId), eq(goodreadsSources.nameLocked, false)));
  }

  /**
   * Adds a followed source, with the user's source count checked under the own source's row lock so
   * two adds at once cannot pass the cap. Returns false when the cap is reached.
   */
  async addSource(userId: number, values: typeof goodreadsSources.$inferInsert, maxSources: number, requestedAt: Date): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const own = await this.ensureOwnSource(userId, tx);
      await tx.select({ id: goodreadsSources.id }).from(goodreadsSources).where(eq(goodreadsSources.id, own.id)).for('update');
      const [row] = await tx.select({ total: count() }).from(goodreadsSources).where(eq(goodreadsSources.userId, userId));
      if ((row?.total ?? 0) >= maxSources) return false;
      await tx.insert(goodreadsSources).values(values);
      await tx.update(goodreadsSources).set({ syncRequestedAt: requestedAt, updatedAt: requestedAt }).where(eq(goodreadsSources.id, own.id));
      return true;
    });
  }

  async removeSource(userId: number, slug: string): Promise<boolean> {
    const removed = await this.db
      .delete(goodreadsSources)
      .where(and(eq(goodreadsSources.userId, userId), eq(goodreadsSources.slug, slug), eq(goodreadsSources.own, false)))
      .returning({ id: goodreadsSources.id });
    return removed.length > 0;
  }
}
