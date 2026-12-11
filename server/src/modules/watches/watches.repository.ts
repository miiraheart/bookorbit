import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { watchEvents, watches, watchSeenReleases, watchTracks } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export type WatchRow = typeof watches.$inferSelect;
export type NewWatchRow = typeof watches.$inferInsert;
export type TrackRow = typeof watchTracks.$inferSelect;

@Injectable()
export class WatchesRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async create(row: NewWatchRow, tracks: Omit<typeof watchTracks.$inferInsert, 'watchId'>[]): Promise<number> {
    return this.db.transaction(async (tx) => {
      const [watch] = await tx.insert(watches).values(row).returning({ id: watches.id });
      if (tracks.length) await tx.insert(watchTracks).values(tracks.map((track) => ({ ...track, watchId: watch!.id })));
      return watch!.id;
    });
  }

  async find(watchId: number): Promise<WatchRow | null> {
    const [row] = await this.db.select().from(watches).where(eq(watches.id, watchId));
    return row ?? null;
  }

  listForUser(userId: number): Promise<WatchRow[]> {
    return this.db
      .select()
      .from(watches)
      .where(and(eq(watches.userId, userId), isNull(watches.stoppedAt)))
      .orderBy(desc(watches.createdAt));
  }

  async activeSeriesFollow(userId: number, seriesId: number): Promise<WatchRow | null> {
    const [row] = await this.db
      .select()
      .from(watches)
      .where(and(eq(watches.userId, userId), eq(watches.kind, 'series'), eq(watches.seriesId, seriesId), isNull(watches.stoppedAt)));
    return row ?? null;
  }

  async activeAuthorFollow(userId: number, hardcoverAuthorId: number): Promise<WatchRow | null> {
    const [row] = await this.db
      .select()
      .from(watches)
      .where(
        and(eq(watches.userId, userId), eq(watches.kind, 'author'), eq(watches.hardcoverAuthorId, hardcoverAuthorId), isNull(watches.stoppedAt)),
      );
    return row ?? null;
  }

  activeAuthorFollows(): Promise<WatchRow[]> {
    return this.db
      .select()
      .from(watches)
      .where(and(eq(watches.kind, 'author'), isNull(watches.stoppedAt)));
  }

  /** The Hardcover books a reader already watches, by an author follow or as a series volume. */
  async watchedHardcoverBooks(userId: number): Promise<Set<number>> {
    const rows = await this.db.execute<{ id: number }>(sql`
      select w.hardcover_book_id as id from watches w
      where w.user_id = ${userId} and w.kind = 'book' and w.stopped_at is null and w.hardcover_book_id is not null
      union
      select v.hardcover_book_id from watches w join series_volumes v on v.id = w.volume_id
      where w.user_id = ${userId} and w.kind = 'book' and w.stopped_at is null and v.hardcover_book_id is not null
    `);
    return new Set(rows.rows.map((row) => Number(row.id)));
  }

  async activeVolumeWatch(userId: number, volumeId: number): Promise<WatchRow | null> {
    const [row] = await this.db
      .select()
      .from(watches)
      .where(and(eq(watches.userId, userId), eq(watches.kind, 'book'), eq(watches.volumeId, volumeId), isNull(watches.stoppedAt)));
    return row ?? null;
  }

  activeSeriesFollows(): Promise<WatchRow[]> {
    return this.db
      .select()
      .from(watches)
      .where(and(eq(watches.kind, 'series'), isNull(watches.stoppedAt)));
  }

  children(parentId: number): Promise<WatchRow[]> {
    return this.db.select().from(watches).where(eq(watches.parentId, parentId));
  }

  async update(watchId: number, patch: Partial<NewWatchRow>): Promise<void> {
    await this.db
      .update(watches)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(watches.id, watchId));
  }

  /** Stops a follow and every book watch it made. */
  async stop(watchId: number): Promise<void> {
    const now = new Date();
    await this.db
      .update(watches)
      .set({ stoppedAt: now, updatedAt: now })
      .where(and(or(eq(watches.id, watchId), eq(watches.parentId, watchId)), isNull(watches.stoppedAt)));
  }

  tracksOf(watchIds: number[]): Promise<TrackRow[]> {
    if (watchIds.length === 0) return Promise.resolve([]);
    return this.db.select().from(watchTracks).where(inArray(watchTracks.watchId, watchIds)).orderBy(asc(watchTracks.id));
  }

  async addTrack(watchId: number, track: Omit<typeof watchTracks.$inferInsert, 'watchId'>): Promise<void> {
    await this.db
      .insert(watchTracks)
      .values({ ...track, watchId })
      .onConflictDoNothing();
  }

  async updateTrack(trackId: number, patch: Partial<typeof watchTracks.$inferInsert>): Promise<void> {
    await this.db
      .update(watchTracks)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(watchTracks.id, trackId));
  }

  /** Every live book watch with its tracks, for the daily pass. */
  async liveBookWatches(): Promise<{ watch: WatchRow; track: TrackRow }[]> {
    return this.db
      .select({ watch: watches, track: watchTracks })
      .from(watchTracks)
      .innerJoin(watches, eq(watches.id, watchTracks.watchId))
      .where(and(eq(watches.kind, 'book'), isNull(watches.stoppedAt), sql`${watchTracks.state} not in ('owned', 'stopped')`));
  }

  /** Tracks due a look at the sources, oldest first. */
  async dueForSearch(now: Date, limit: number): Promise<{ watch: WatchRow; track: TrackRow }[]> {
    return this.db
      .select({ watch: watches, track: watchTracks })
      .from(watchTracks)
      .innerJoin(watches, eq(watches.id, watchTracks.watchId))
      .where(
        and(
          eq(watches.kind, 'book'),
          isNull(watches.stoppedAt),
          inArray(watchTracks.state, ['dated', 'released', 'found_below_wish', 'owned_below']),
          isNotNull(watchTracks.nextSearchAt),
          lte(watchTracks.nextSearchAt, now),
          or(isNull(watchTracks.pausedUntil), lte(watchTracks.pausedUntil, now)),
        ),
      )
      .orderBy(asc(watchTracks.nextSearchAt))
      .limit(limit);
  }

  /** Events of a kind since a time, for every reader: the source searches of the last day. */
  async countAllEvents(kind: string, since: Date): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(watchEvents)
      .where(and(eq(watchEvents.kind, kind), gte(watchEvents.createdAt, since)));
    return row?.count ?? 0;
  }

  async requestStatuses(requestIds: number[]): Promise<Map<number, { status: string; matchedBookId: number | null }>> {
    if (requestIds.length === 0) return new Map();
    const rows = await this.db
      .select({ id: schema.bookRequests.id, status: schema.bookRequests.status, matchedBookId: schema.bookRequests.matchedBookId })
      .from(schema.bookRequests)
      .where(inArray(schema.bookRequests.id, requestIds));
    return new Map(rows.map(({ id, ...rest }) => [id, rest]));
  }

  /** Writes the event unless one with the same key exists. True when it is new, which is when it alerts. */
  async recordEvent(event: typeof watchEvents.$inferInsert): Promise<boolean> {
    const inserted = await this.db.insert(watchEvents).values(event).onConflictDoNothing().returning({ id: watchEvents.id });
    return inserted.length > 0;
  }

  events(watchId: number, limit = 100) {
    return this.db.select().from(watchEvents).where(eq(watchEvents.watchId, watchId)).orderBy(desc(watchEvents.createdAt)).limit(limit);
  }

  async seeRelease(trackId: number, releaseKey: string, title: string, tier: number | null): Promise<boolean> {
    const inserted = await this.db
      .insert(watchSeenReleases)
      .values({ trackId, releaseKey: releaseKey.slice(0, 300), title, tier })
      .onConflictDoNothing()
      .returning({ id: watchSeenReleases.id });
    return inserted.length > 0;
  }

  async forgetEvent(dedupeKey: string): Promise<void> {
    await this.db.delete(watchEvents).where(eq(watchEvents.dedupeKey, dedupeKey));
  }

  async countEvents(userId: number, kind: string, since: Date): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(watchEvents)
      .where(and(eq(watchEvents.userId, userId), eq(watchEvents.kind, kind), gte(watchEvents.createdAt, since)));
    return row?.count ?? 0;
  }
}
