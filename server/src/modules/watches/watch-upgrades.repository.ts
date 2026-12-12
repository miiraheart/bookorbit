import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { isAudioFormat, type BookRequestMediaKind, type OwnedCopyFacts, type WatchUpgradeOffer } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { watchUpgrades } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export type UpgradeRow = typeof watchUpgrades.$inferSelect;

/** A copy on the shelf as the release profile judges it, and which format it is. */
export interface ShelfCopy extends OwnedCopyFacts {
  bookId: number;
  mediaKind: BookRequestMediaKind;
}

/** Better editions that landed beside an older copy, and what the shelf says about each copy. */
@Injectable()
export class WatchUpgradesRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async shelfCopies(bookIds: number[]): Promise<ShelfCopy[]> {
    if (bookIds.length === 0) return [];
    const files = await this.db
      .select({ bookId: schema.bookFiles.bookId, format: schema.bookFiles.format, bitrateKbps: schema.bookFiles.bitrateKbps })
      .from(schema.bookFiles)
      .where(and(inArray(schema.bookFiles.bookId, bookIds), eq(schema.bookFiles.role, 'content')));
    const metadata = await this.db
      .select({
        bookId: schema.bookMetadata.bookId,
        title: schema.bookMetadata.title,
        publisher: schema.bookMetadata.publisher,
        language: schema.bookMetadata.language,
      })
      .from(schema.bookMetadata)
      .where(inArray(schema.bookMetadata.bookId, bookIds));
    const readers = await this.db
      .select({ bookId: schema.bookNarrators.bookId, name: schema.narrators.name })
      .from(schema.bookNarrators)
      .innerJoin(schema.narrators, eq(schema.narrators.id, schema.bookNarrators.narratorId))
      .where(inArray(schema.bookNarrators.bookId, bookIds));
    return bookIds
      .map((bookId): ShelfCopy | null => {
        const own = files.filter((file) => file.bookId === bookId && file.format);
        if (own.length === 0) return null;
        const meta = metadata.find((row) => row.bookId === bookId);
        const bitrates = own.map((file) => file.bitrateKbps).filter((rate): rate is number => rate !== null);
        return {
          bookId,
          mediaKind: own.some((file) => isAudioFormat(file.format!)) ? 'audiobook' : 'ebook',
          formats: [...new Set(own.map((file) => file.format!.toLowerCase()))],
          bitrateKbps: bitrates.length ? Math.max(...bitrates) : null,
          narrators: readers.filter((row) => row.bookId === bookId).map((row) => row.name),
          publisher: meta?.publisher ?? null,
          language: meta?.language ?? null,
          title: meta?.title ?? null,
        };
      })
      .filter((copy): copy is ShelfCopy => copy !== null);
  }

  /** Library books credited to an author, by name, for telling which of their works are on the shelf. */
  async booksByAuthor(name: string): Promise<{ bookId: number; title: string | null }[]> {
    if (!name.trim()) return [];
    return this.db
      .select({ bookId: schema.bookAuthors.bookId, title: schema.bookMetadata.title })
      .from(schema.bookAuthors)
      .innerJoin(schema.authors, eq(schema.authors.id, schema.bookAuthors.authorId))
      .innerJoin(schema.bookMetadata, eq(schema.bookMetadata.bookId, schema.bookAuthors.bookId))
      .where(sql`lower(${schema.authors.name}) = lower(${name.trim()})`);
  }

  /** Tracks of hers where a release better than the copy on the shelf was announced, with the best one seen. */
  async offers(userId: number): Promise<WatchUpgradeOffer[]> {
    const result = await this.db.execute<{
      track_id: number;
      watch_id: number;
      title: string;
      media_kind: BookRequestMediaKind;
      book_id: number | null;
      release_title: string | null;
      series_id: number | null;
    }>(sql`
      select t.id as track_id, w.id as watch_id, w.title, t.media_kind, t.upgrade_from_book_id as book_id, w.series_id,
        (select r.title from watch_seen_releases r where r.track_id = t.id order by r.tier asc nulls last, r.first_seen_at desc limit 1) as release_title
      from watch_tracks t
      join watches w on w.id = t.watch_id
      where w.user_id = ${userId} and w.stopped_at is null and t.state = 'owned_below' and t.request_id is null
        and exists (select 1 from watch_events e where e.track_id = t.id and e.kind = 'watch_upgrade_available')
      order by w.title
    `);
    return result.rows.map((row) => ({
      trackId: Number(row.track_id),
      watchId: Number(row.watch_id),
      title: row.title,
      mediaKind: row.media_kind,
      bookId: row.book_id === null ? null : Number(row.book_id),
      releaseTitle: row.release_title,
      seriesId: row.series_id === null ? null : Number(row.series_id),
    }));
  }

  /** The plain EPUB file of a book, for read-along pairing. */
  async epubFileId(bookId: number): Promise<number | null> {
    const [row] = await this.db
      .select({ id: schema.bookFiles.id })
      .from(schema.bookFiles)
      .where(and(eq(schema.bookFiles.bookId, bookId), eq(schema.bookFiles.role, 'content'), sql`lower(${schema.bookFiles.format}) = 'epub'`))
      .limit(1);
    return row?.id ?? null;
  }

  /** A new upgrade waiting for her answer; null when this pair of copies was already recorded. */
  async record(userId: number, trackId: number | null, oldBookId: number, newBookId: number): Promise<number | null> {
    const [row] = await this.db
      .insert(watchUpgrades)
      .values({ userId, trackId, oldBookId, newBookId })
      .onConflictDoNothing()
      .returning({ id: watchUpgrades.id });
    return row?.id ?? null;
  }

  async setMoved(id: number, moved: string[]): Promise<void> {
    await this.db.update(watchUpgrades).set({ moved }).where(eq(watchUpgrades.id, id));
  }

  async find(id: number): Promise<UpgradeRow | null> {
    const [row] = await this.db.select().from(watchUpgrades).where(eq(watchUpgrades.id, id));
    return row ?? null;
  }

  async answer(id: number, status: 'removed' | 'kept'): Promise<void> {
    await this.db.update(watchUpgrades).set({ status, answeredAt: new Date() }).where(eq(watchUpgrades.id, id));
  }

  async pending(userId: number): Promise<(UpgradeRow & { oldTitle: string | null; newTitle: string | null })[]> {
    const rows = await this.db
      .select()
      .from(watchUpgrades)
      .where(and(eq(watchUpgrades.userId, userId), eq(watchUpgrades.status, 'pending')))
      .orderBy(desc(watchUpgrades.createdAt));
    const ids = rows.flatMap((row) => [row.oldBookId, row.newBookId]);
    const titles = ids.length
      ? await this.db
          .select({ bookId: schema.bookMetadata.bookId, title: schema.bookMetadata.title })
          .from(schema.bookMetadata)
          .where(inArray(schema.bookMetadata.bookId, ids))
      : [];
    const titleOf = new Map(titles.map((row) => [row.bookId, row.title]));
    return rows.map((row) => ({ ...row, oldTitle: titleOf.get(row.oldBookId) ?? null, newTitle: titleOf.get(row.newBookId) ?? null }));
  }

  /** Her collections, Next Up among them, point at the new copy where they held the old one. Returns how many moved. */
  async moveCollections(userId: number, oldBookId: number, newBookId: number): Promise<number> {
    const result = await this.db.execute(sql`
      update collection_books cb set book_id = ${newBookId}
      where cb.book_id = ${oldBookId}
        and cb.collection_id in (select id from collections where user_id = ${userId})
        and not exists (select 1 from collection_books t where t.collection_id = cb.collection_id and t.book_id = ${newBookId})
    `);
    return result.rowCount ?? 0;
  }
}
