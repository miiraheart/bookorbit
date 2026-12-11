import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { AUDIO_FORMAT_LIST } from '@bookorbit/types';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  bookFiles,
  bookMetadata,
  bookRequests,
  playlistImportRemaps,
  playlistItems,
  playlists,
  upNextHistory,
  userBookStatus,
  type NewPlaylist,
  type Playlist,
} from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

const AUDIO_FORMATS_SQL = sql.join(
  AUDIO_FORMAT_LIST.map((format) => sql`${format}`),
  sql`, `,
);

export type PlaylistStats = { itemCount: number; finishedCount: number; totalSeconds: number; coverBookIds: number[] };

export type BookMediaFacts = { bookId: number; durationSeconds: number | null; hasEbook: boolean; hasAudio: boolean };

@Injectable()
export class PlaylistsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  findAllForUser(userId: number): Promise<Playlist[]> {
    return this.db
      .select()
      .from(playlists)
      .where(and(eq(playlists.userId, userId), ne(playlists.kind, 'queue')))
      .orderBy(asc(playlists.displayOrder), asc(playlists.name));
  }

  async findOwned(id: number, userId: number): Promise<Playlist | null> {
    const [row] = await this.db
      .select()
      .from(playlists)
      .where(and(eq(playlists.id, id), eq(playlists.userId, userId)))
      .limit(1);
    return row ?? null;
  }

  async insert(values: NewPlaylist): Promise<Playlist> {
    const [row] = await this.db.insert(playlists).values(values).returning();
    return row!;
  }

  async update(id: number, userId: number, values: Partial<NewPlaylist>): Promise<Playlist | null> {
    const [row] = await this.db
      .update(playlists)
      .set({ ...values, updatedAt: new Date() })
      .where(and(eq(playlists.id, id), eq(playlists.userId, userId)))
      .returning();
    return row ?? null;
  }

  async touch(id: number): Promise<void> {
    await this.db.update(playlists).set({ updatedAt: new Date() }).where(eq(playlists.id, id));
  }

  async delete(id: number, userId: number): Promise<boolean> {
    const rows = await this.db
      .delete(playlists)
      .where(and(eq(playlists.id, id), eq(playlists.userId, userId)))
      .returning({ id: playlists.id });
    return rows.length > 0;
  }

  async nameTaken(userId: number, name: string, exceptId?: number): Promise<boolean> {
    const rows = await this.db
      .select({ id: playlists.id })
      .from(playlists)
      .where(
        and(eq(playlists.userId, userId), sql`lower(${playlists.name}) = lower(${name})`, exceptId ? sql`${playlists.id} <> ${exceptId}` : undefined),
      )
      .limit(1);
    return rows.length > 0;
  }

  async nextDisplayOrder(userId: number): Promise<number> {
    const [row] = await this.db
      .select({ value: sql<number>`coalesce(max(${playlists.displayOrder}), -1) + 1` })
      .from(playlists)
      .where(eq(playlists.userId, userId));
    return Number(row?.value ?? 0);
  }

  async updateDisplayOrders(userId: number, orderedIds: number[]): Promise<number> {
    if (orderedIds.length === 0) return 0;
    const cases = sql.join(
      orderedIds.map((id, index) => sql`when ${id} then ${index}`),
      sql` `,
    );
    const rows = await this.db
      .update(playlists)
      .set({ displayOrder: sql`(case ${playlists.id} ${cases} end)::int` })
      .where(and(eq(playlists.userId, userId), inArray(playlists.id, orderedIds)))
      .returning({ id: playlists.id });
    return rows.length;
  }

  findItems(playlistId: number) {
    return this.db
      .select({
        item: playlistItems,
        requestStatus: bookRequests.status,
        requestBookId: bookRequests.matchedBookId,
      })
      .from(playlistItems)
      .leftJoin(bookRequests, eq(bookRequests.id, playlistItems.requestId))
      .where(eq(playlistItems.playlistId, playlistId))
      .orderBy(asc(playlistItems.position), asc(playlistItems.id));
  }

  async findBookIds(playlistId: number): Promise<number[]> {
    const rows = await this.db
      .select({ bookId: playlistItems.bookId })
      .from(playlistItems)
      .where(and(eq(playlistItems.playlistId, playlistId), isNotNull(playlistItems.bookId)))
      .orderBy(asc(playlistItems.position));
    return rows.map((row) => row.bookId!);
  }

  /**
   * Inserts the books in the order given, at a 0-based position, shifting the rows after it, and
   * leaves out the ones the list already holds. One transaction, so positions stay gapless.
   */
  async insertBooks(playlistId: number, bookIds: number[], at: number | 'end'): Promise<{ added: number; skipped: number }> {
    return this.db.transaction(async (tx) => {
      const existing = await tx
        .select({ bookId: playlistItems.bookId, position: playlistItems.position })
        .from(playlistItems)
        .where(eq(playlistItems.playlistId, playlistId));
      const held = new Set(existing.map((row) => row.bookId).filter((id): id is number => id !== null));
      const fresh = [...new Set(bookIds)].filter((id) => !held.has(id));
      if (fresh.length === 0) return { added: 0, skipped: bookIds.length };
      const count = existing.length;
      const start = at === 'end' ? count : Math.max(0, Math.min(at, count));
      if (start < count) {
        await tx
          .update(playlistItems)
          .set({ position: sql`${playlistItems.position} + ${fresh.length}` })
          .where(and(eq(playlistItems.playlistId, playlistId), sql`${playlistItems.position} >= ${start}`));
      }
      await tx.insert(playlistItems).values(fresh.map((bookId, index) => ({ playlistId, bookId, position: start + index })));
      return { added: fresh.length, skipped: bookIds.length - fresh.length };
    });
  }

  async insertWanted(
    playlistId: number,
    rows: Array<{ title: string; author: string | null; isbn: string | null; label: string | null; bookId: number | null }>,
  ): Promise<number> {
    if (rows.length === 0) return 0;
    return this.db.transaction(async (tx) => {
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(playlistItems)
        .where(eq(playlistItems.playlistId, playlistId));
      const seen = new Set<number>();
      const kept = rows.filter((row) => {
        if (row.bookId === null) return true;
        if (seen.has(row.bookId)) return false;
        seen.add(row.bookId);
        return true;
      });
      const values = kept.map((row, index) => ({
        playlistId,
        bookId: row.bookId,
        label: row.label,
        position: Number(count) + index,
        wantedTitle: row.bookId === null ? row.title : null,
        wantedAuthor: row.bookId === null ? row.author : null,
        wantedIsbn: row.bookId === null ? row.isbn : null,
      }));
      await tx.insert(playlistItems).values(values);
      return values.length;
    });
  }

  /** Removes rows and closes the gaps they leave. */
  async deleteItems(playlistId: number, itemIds: number[]): Promise<number> {
    if (itemIds.length === 0) return 0;
    return this.db.transaction(async (tx) => {
      const removed = await tx
        .delete(playlistItems)
        .where(and(eq(playlistItems.playlistId, playlistId), inArray(playlistItems.id, itemIds)))
        .returning({ id: playlistItems.id });
      await this.renumber(tx, playlistId);
      return removed.length;
    });
  }

  async deleteBooks(playlistId: number, bookIds: number[]): Promise<number> {
    if (bookIds.length === 0) return 0;
    return this.db.transaction(async (tx) => {
      const removed = await tx
        .delete(playlistItems)
        .where(and(eq(playlistItems.playlistId, playlistId), inArray(playlistItems.bookId, bookIds)))
        .returning({ id: playlistItems.id });
      await this.renumber(tx, playlistId);
      return removed.length;
    });
  }

  findItemsByIds(playlistId: number, itemIds: number[]) {
    if (itemIds.length === 0) return Promise.resolve([]);
    return this.db
      .select()
      .from(playlistItems)
      .where(and(eq(playlistItems.playlistId, playlistId), inArray(playlistItems.id, itemIds)))
      .orderBy(asc(playlistItems.position));
  }

  /** Writes the full order. Ids the list does not hold are ignored; rows not named keep their relative order after the named ones. */
  async reorder(playlistId: number, itemIds: number[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .select({ id: playlistItems.id })
        .from(playlistItems)
        .where(eq(playlistItems.playlistId, playlistId))
        .orderBy(asc(playlistItems.position));
      const known = new Set(rows.map((row) => row.id));
      const named = itemIds.filter((id) => known.has(id));
      const namedSet = new Set(named);
      const order = [...named, ...rows.map((row) => row.id).filter((id) => !namedSet.has(id))];
      await this.writePositions(tx, order);
    });
  }

  async updateItem(playlistId: number, itemId: number, values: Partial<typeof playlistItems.$inferInsert>) {
    const [row] = await this.db
      .update(playlistItems)
      .set(values)
      .where(and(eq(playlistItems.playlistId, playlistId), eq(playlistItems.id, itemId)))
      .returning();
    return row ?? null;
  }

  /** Fills wanted rows whose request has landed a book, once per read. */
  async fillLandedRequests(playlistId: number): Promise<number> {
    const result = await this.db.execute(sql`
      update playlist_items pi
      set book_id = br.matched_book_id, wanted_title = null, wanted_author = null, wanted_isbn = null
      from book_requests br
      where pi.playlist_id = ${playlistId}
        and pi.book_id is null
        and pi.request_id = br.id
        and br.matched_book_id is not null
        and not exists (
          select 1 from playlist_items other where other.playlist_id = pi.playlist_id and other.book_id = br.matched_book_id
        )
    `);
    return result.rowCount ?? 0;
  }

  async statsFor(userId: number, playlistIds: number[]): Promise<Map<number, PlaylistStats>> {
    const stats = new Map<number, PlaylistStats>();
    if (playlistIds.length === 0) return stats;
    const ids = sql.join(
      playlistIds.map((id) => sql`${id}`),
      sql`, `,
    );
    const result = await this.db.execute<{
      playlist_id: number;
      item_count: number;
      finished_count: number;
      total_seconds: number;
      cover_book_ids: number[] | null;
    }>(sql`
      select
        pi.playlist_id,
        count(*)::int as item_count,
        count(*) filter (where ubs.status = 'read')::int as finished_count,
        coalesce(sum(audio.seconds), 0)::int as total_seconds,
        (array_agg(pi.book_id order by pi.position) filter (where pi.book_id is not null))[1:4] as cover_book_ids
      from playlist_items pi
      left join user_book_status ubs on ubs.book_id = pi.book_id and ubs.user_id = ${userId}
      left join lateral (
        select sum(bf.duration_seconds) as seconds
        from book_files bf
        where bf.book_id = pi.book_id and bf.role = 'content' and lower(bf.format) in (${AUDIO_FORMATS_SQL})
      ) audio on true
      where pi.playlist_id in (${ids})
      group by pi.playlist_id
    `);
    for (const row of result.rows) {
      stats.set(Number(row.playlist_id), {
        itemCount: Number(row.item_count),
        finishedCount: Number(row.finished_count),
        totalSeconds: Number(row.total_seconds),
        coverBookIds: (row.cover_book_ids ?? []).map(Number),
      });
    }
    return stats;
  }

  async mediaFacts(bookIds: number[]): Promise<Map<number, BookMediaFacts>> {
    const facts = new Map<number, BookMediaFacts>();
    if (bookIds.length === 0) return facts;
    const rows = await this.db
      .select({
        bookId: bookFiles.bookId,
        seconds: sql<number | null>`sum(${bookFiles.durationSeconds}) filter (where lower(${bookFiles.format}) in (${AUDIO_FORMATS_SQL}))`,
        audio: sql<boolean>`bool_or(lower(${bookFiles.format}) in (${AUDIO_FORMATS_SQL}))`,
        ebook: sql<boolean>`bool_or(lower(${bookFiles.format}) not in (${AUDIO_FORMATS_SQL}))`,
      })
      .from(bookFiles)
      .where(and(inArray(bookFiles.bookId, bookIds), eq(bookFiles.role, 'content'), isNotNull(bookFiles.format)))
      .groupBy(bookFiles.bookId);
    for (const row of rows) {
      facts.set(row.bookId, {
        bookId: row.bookId,
        durationSeconds: row.seconds === null ? null : Number(row.seconds),
        hasEbook: row.ebook === true,
        hasAudio: row.audio === true,
      });
    }
    return facts;
  }

  async bookIndex(userId: number) {
    return this.db
      .select({ playlistId: playlists.id, name: playlists.name, bookId: playlistItems.bookId })
      .from(playlists)
      .leftJoin(playlistItems, eq(playlistItems.playlistId, playlists.id))
      .where(and(eq(playlists.userId, userId), eq(playlists.kind, 'manual'), eq(playlists.archived, false)))
      .orderBy(asc(playlists.displayOrder), asc(playlists.name));
  }

  async findRemaps(userId: number, sourceKeys: string[]): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (sourceKeys.length === 0) return map;
    const rows = await this.db
      .select({ sourceKey: playlistImportRemaps.sourceKey, bookId: playlistImportRemaps.bookId })
      .from(playlistImportRemaps)
      .where(and(eq(playlistImportRemaps.userId, userId), inArray(playlistImportRemaps.sourceKey, sourceKeys)));
    for (const row of rows) map.set(row.sourceKey, row.bookId);
    return map;
  }

  async saveRemaps(userId: number, remaps: Array<{ sourceKey: string; bookId: number }>): Promise<void> {
    if (remaps.length === 0) return;
    await this.db
      .insert(playlistImportRemaps)
      .values(remaps.map((remap) => ({ userId, ...remap })))
      .onConflictDoUpdate({ target: [playlistImportRemaps.userId, playlistImportRemaps.sourceKey], set: { bookId: sql`excluded.book_id` } });
  }

  async findQueue(userId: number): Promise<Playlist | null> {
    const [row] = await this.db
      .select()
      .from(playlists)
      .where(and(eq(playlists.userId, userId), eq(playlists.kind, 'queue')))
      .limit(1);
    return row ?? null;
  }

  async ensureQueue(userId: number, name: string): Promise<Playlist> {
    await this.db.insert(playlists).values({ userId, name, kind: 'queue', displayOrder: -1 }).onConflictDoNothing();
    return (await this.findQueue(userId))!;
  }

  /**
   * Makes the queue row mirror the Next Up order: one row per queued book in that order, wanted rows
   * after them in their own order. Rows keep their notes; books that left the queue lose theirs.
   */
  async syncQueue(queueId: number, bookIds: number[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .select({ id: playlistItems.id, bookId: playlistItems.bookId })
        .from(playlistItems)
        .where(eq(playlistItems.playlistId, queueId))
        .orderBy(asc(playlistItems.position), asc(playlistItems.id));
      const queued = new Set(bookIds);
      const stale = rows.filter((row) => row.bookId !== null && !queued.has(row.bookId)).map((row) => row.id);
      if (stale.length > 0) await tx.delete(playlistItems).where(inArray(playlistItems.id, stale));
      const held = new Set(rows.map((row) => row.bookId).filter((id): id is number => id !== null));
      const missing = bookIds.filter((id) => !held.has(id));
      const wantedCount = rows.filter((row) => row.bookId === null).length;
      if (missing.length > 0) {
        await tx
          .insert(playlistItems)
          .values(missing.map((bookId, index) => ({ playlistId: queueId, bookId, position: bookIds.length + wantedCount + index })));
      }
      const all = await tx
        .select({ id: playlistItems.id, bookId: playlistItems.bookId })
        .from(playlistItems)
        .where(eq(playlistItems.playlistId, queueId))
        .orderBy(asc(playlistItems.position), asc(playlistItems.id));
      const byBook = new Map(all.filter((row) => row.bookId !== null).map((row) => [row.bookId!, row.id]));
      const order = [
        ...bookIds.map((id) => byBook.get(id)!).filter((id) => id !== undefined),
        ...all.filter((row) => row.bookId === null).map((row) => row.id),
      ];
      await this.writePositions(tx, order);
    });
  }

  /** Wanted rows of a playlist whose request has landed a book, with that book. */
  findLandedWanted(playlistId: number) {
    return this.db
      .select({ itemId: playlistItems.id, bookId: bookRequests.matchedBookId })
      .from(playlistItems)
      .innerJoin(bookRequests, eq(bookRequests.id, playlistItems.requestId))
      .where(and(eq(playlistItems.playlistId, playlistId), isNull(playlistItems.bookId), isNotNull(bookRequests.matchedBookId)));
  }

  async findHistory(userId: number, limit: number) {
    return this.db
      .select({ bookId: upNextHistory.bookId, title: bookMetadata.title, finishedAt: upNextHistory.finishedAt })
      .from(upNextHistory)
      .leftJoin(bookMetadata, eq(bookMetadata.bookId, upNextHistory.bookId))
      .where(eq(upNextHistory.userId, userId))
      .orderBy(desc(upNextHistory.finishedAt))
      .limit(limit);
  }

  async deleteHistory(userId: number, bookId: number): Promise<boolean> {
    const rows = await this.db
      .delete(upNextHistory)
      .where(and(eq(upNextHistory.userId, userId), eq(upNextHistory.bookId, bookId)))
      .returning({ bookId: upNextHistory.bookId });
    return rows.length > 0;
  }

  /** The book the reader has open: the latest one in progress and not finished. */
  async findNowBookId(userId: number): Promise<number | null> {
    const [row] = await this.db
      .select({ bookId: userBookStatus.bookId })
      .from(userBookStatus)
      .where(and(eq(userBookStatus.userId, userId), inArray(userBookStatus.status, ['reading', 'rereading'])))
      .orderBy(desc(userBookStatus.updatedAt))
      .limit(1);
    return row?.bookId ?? null;
  }

  async findSeriesBookIds(seriesId: number): Promise<number[]> {
    const result = await this.db.execute<{ book_id: number }>(sql`
      select m.book_id from book_series_memberships m
      join books b on b.id = m.book_id and b.status = 'present'
      where m.series_id = ${seriesId}
      order by case when m.series_index ~ '^[0-9]+(\\.[0-9]+)?$' then m.series_index::numeric end nulls last, m.series_index, m.book_id
    `);
    return result.rows.map((row) => Number(row.book_id));
  }

  async findFinished(userId: number, bookIds: number[]): Promise<Set<number>> {
    if (bookIds.length === 0) return new Set();
    const rows = await this.db
      .select({ bookId: userBookStatus.bookId })
      .from(userBookStatus)
      .where(and(eq(userBookStatus.userId, userId), inArray(userBookStatus.bookId, bookIds), eq(userBookStatus.status, 'read')));
    return new Set(rows.map((row) => row.bookId));
  }

  private async renumber(tx: Parameters<Parameters<Db['transaction']>[0]>[0], playlistId: number): Promise<void> {
    const rows = await tx
      .select({ id: playlistItems.id })
      .from(playlistItems)
      .where(eq(playlistItems.playlistId, playlistId))
      .orderBy(asc(playlistItems.position), asc(playlistItems.id));
    await this.writePositions(
      tx,
      rows.map((row) => row.id),
    );
  }

  private async writePositions(tx: Parameters<Parameters<Db['transaction']>[0]>[0], orderedIds: number[]): Promise<void> {
    if (orderedIds.length === 0) return;
    const cases = sql.join(
      orderedIds.map((id, index) => sql`when ${id} then ${index}`),
      sql` `,
    );
    await tx
      .update(playlistItems)
      .set({ position: sql`(case ${playlistItems.id} ${cases} end)::int` })
      .where(inArray(playlistItems.id, orderedIds));
  }
}
