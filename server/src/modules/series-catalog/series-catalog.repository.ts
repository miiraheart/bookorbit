import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { bookSeries, bookSeriesMemberships, seriesMatchQueue, seriesVolumeBooks, seriesVolumes } from '../../db/schema';
import type { VolumeDraft } from './hardcover-series.mapper';
import type { MemberBook } from './series-match';

type Db = NodePgDatabase<typeof schema>;

export type SeriesRow = typeof bookSeries.$inferSelect;
export type VolumeRow = typeof seriesVolumes.$inferSelect;
export type NewVolumeRow = typeof seriesVolumes.$inferInsert;

export interface MemberRow extends MemberBook {
  authors: string[];
  goodreadsId: string | null;
}

@Injectable()
export class SeriesCatalogRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async findSeries(seriesId: number): Promise<SeriesRow | null> {
    const [row] = await this.db.select().from(bookSeries).where(eq(bookSeries.id, seriesId));
    return row ?? null;
  }

  findSeriesMany(seriesIds: number[]): Promise<SeriesRow[]> {
    if (seriesIds.length === 0) return Promise.resolve([]);
    return this.db.select().from(bookSeries).where(inArray(bookSeries.id, seriesIds));
  }

  /** Library series linked to one Hardcover series. */
  findSeriesByHardcoverId(hardcoverSeriesId: number): Promise<SeriesRow[]> {
    return this.db.select().from(bookSeries).where(eq(bookSeries.hardcoverSeriesId, hardcoverSeriesId));
  }

  /** The library books of a series, with the identifiers matching can use. */
  async findMembers(seriesId: number): Promise<MemberRow[]> {
    const rows = await this.db.execute<{
      book_id: number;
      title: string | null;
      series_index: string | null;
      isbn13: string | null;
      audible_id: string | null;
      hardcover_id: string | null;
      goodreads_id: string | null;
      authors: string[] | null;
    }>(sql`
      SELECT m.book_id, bm.title, m.series_index, bm.isbn13, bm.audible_id, bm.hardcover_id, bm.goodreads_id,
        ARRAY(SELECT a.name FROM ${schema.bookAuthors} ba JOIN ${schema.authors} a ON a.id = ba.author_id
              WHERE ba.book_id = m.book_id ORDER BY ba.display_order) AS authors
      FROM ${bookSeriesMemberships} m
      LEFT JOIN ${schema.bookMetadata} bm ON bm.book_id = m.book_id
      WHERE m.series_id = ${seriesId} AND (m.series_unit IS NULL OR m.series_unit = 'volume')
    `);
    return rows.rows.map((row) => ({
      bookId: row.book_id,
      title: row.title,
      seriesIndex: row.series_index === null ? null : Number(row.series_index),
      isbn13: row.isbn13,
      asin: row.audible_id,
      hardcoverSlug: row.hardcover_id,
      goodreadsId: row.goodreads_id,
      authors: row.authors ?? [],
    }));
  }

  findVolumes(seriesId: number): Promise<VolumeRow[]> {
    return this.db
      .select()
      .from(seriesVolumes)
      .where(eq(seriesVolumes.seriesId, seriesId))
      .orderBy(sql`${seriesVolumes.position} asc nulls last`, asc(seriesVolumes.id));
  }

  findVolumesOfSeries(seriesIds: number[]): Promise<VolumeRow[]> {
    if (seriesIds.length === 0) return Promise.resolve([]);
    return this.db
      .select()
      .from(seriesVolumes)
      .where(inArray(seriesVolumes.seriesId, seriesIds))
      .orderBy(asc(seriesVolumes.seriesId), sql`${seriesVolumes.position} asc nulls last`, asc(seriesVolumes.id));
  }

  async findVolume(volumeId: number): Promise<VolumeRow | null> {
    const [row] = await this.db.select().from(seriesVolumes).where(eq(seriesVolumes.id, volumeId));
    return row ?? null;
  }

  /**
   * Writes what Hardcover says, volume by volume. A pinned volume is left as the person left it;
   * a volume Hardcover no longer lists stays, since a library book may be linked to it.
   */
  async applyDrafts(seriesId: number, drafts: VolumeDraft[]): Promise<number> {
    let added = 0;
    await this.db.transaction(async (tx) => {
      const existing = await tx.select().from(seriesVolumes).where(eq(seriesVolumes.seriesId, seriesId));
      const byHardcover = new Map(existing.filter((row) => row.hardcoverBookId !== null).map((row) => [row.hardcoverBookId!, row]));
      for (const draft of drafts) {
        const values = {
          position: draft.position,
          label: draft.label,
          kind: draft.kind,
          coversFrom: draft.coversFrom,
          coversTo: draft.coversTo,
          title: draft.title,
          coverUrl: draft.coverUrl,
          releaseDate: draft.releaseDate,
          audioReleaseDate: draft.audioReleaseDate,
          asin: draft.asin,
          hardcoverSlug: draft.hardcoverSlug,
          isbn13: draft.isbn13,
          narrators: draft.narrators,
        };
        const current = byHardcover.get(draft.hardcoverBookId);
        if (current) {
          if (current.pinned) continue;
          await tx
            .update(seriesVolumes)
            .set({ ...values, audioReleaseDate: values.audioReleaseDate ?? current.audioReleaseDate, updatedAt: new Date() })
            .where(eq(seriesVolumes.id, current.id));
        } else {
          await tx.insert(seriesVolumes).values({ ...values, seriesId, hardcoverBookId: draft.hardcoverBookId, source: 'hardcover' });
          added += 1;
        }
      }
    });
    return added;
  }

  async insertVolume(values: NewVolumeRow): Promise<number> {
    const [row] = await this.db.insert(seriesVolumes).values(values).returning({ id: seriesVolumes.id });
    return row!.id;
  }

  async updateVolume(volumeId: number, patch: Partial<NewVolumeRow>): Promise<void> {
    await this.db
      .update(seriesVolumes)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(seriesVolumes.id, volumeId));
  }

  async findLinks(seriesId: number): Promise<{ volumeId: number; bookId: number; origin: 'auto' | 'manual' }[]> {
    return this.db
      .select({ volumeId: seriesVolumeBooks.volumeId, bookId: seriesVolumeBooks.bookId, origin: seriesVolumeBooks.origin })
      .from(seriesVolumeBooks)
      .innerJoin(seriesVolumes, eq(seriesVolumes.id, seriesVolumeBooks.volumeId))
      .where(eq(seriesVolumes.seriesId, seriesId));
  }

  async findLinksOfSeries(seriesIds: number[]): Promise<{ seriesId: number; volumeId: number; bookId: number }[]> {
    if (seriesIds.length === 0) return [];
    return this.db
      .select({ seriesId: seriesVolumes.seriesId, volumeId: seriesVolumeBooks.volumeId, bookId: seriesVolumeBooks.bookId })
      .from(seriesVolumeBooks)
      .innerJoin(seriesVolumes, eq(seriesVolumes.id, seriesVolumeBooks.volumeId))
      .where(inArray(seriesVolumes.seriesId, seriesIds));
  }

  async findVolumeBookIds(volumeId: number): Promise<number[]> {
    const rows = await this.db.select({ bookId: seriesVolumeBooks.bookId }).from(seriesVolumeBooks).where(eq(seriesVolumeBooks.volumeId, volumeId));
    return rows.map((row) => row.bookId);
  }

  /** A linked book no longer waits in the confirm queue: its open questions go. */
  async link(volumeId: number, bookId: number, origin: 'auto' | 'manual', matchedBy: string): Promise<void> {
    await this.db.insert(seriesVolumeBooks).values({ volumeId, bookId, origin, matchedBy }).onConflictDoNothing();
    await this.db.delete(seriesMatchQueue).where(and(eq(seriesMatchQueue.bookId, bookId), eq(seriesMatchQueue.status, 'pending')));
  }

  async unlink(volumeId: number, bookId: number): Promise<void> {
    await this.db.delete(seriesVolumeBooks).where(and(eq(seriesVolumeBooks.volumeId, volumeId), eq(seriesVolumeBooks.bookId, bookId)));
  }

  /** Queued once: a pair a person rejected stays rejected. */
  async queue(volumeId: number, bookId: number, score: number, reason: string): Promise<boolean> {
    const inserted = await this.db
      .insert(seriesMatchQueue)
      .values({ volumeId, bookId, score, reason: reason.slice(0, 200) })
      .onConflictDoNothing()
      .returning({ id: seriesMatchQueue.id });
    return inserted.length > 0;
  }

  async rejectedPairs(seriesId: number): Promise<Set<string>> {
    const rows = await this.db
      .select({ volumeId: seriesMatchQueue.volumeId, bookId: seriesMatchQueue.bookId })
      .from(seriesMatchQueue)
      .innerJoin(seriesVolumes, eq(seriesVolumes.id, seriesMatchQueue.volumeId))
      .where(and(eq(seriesVolumes.seriesId, seriesId), eq(seriesMatchQueue.status, 'rejected')));
    return new Set(rows.map((row) => `${row.volumeId}:${row.bookId}`));
  }

  async pendingMatches(seriesId?: number) {
    return this.db
      .select({
        id: seriesMatchQueue.id,
        seriesId: seriesVolumes.seriesId,
        seriesName: bookSeries.name,
        volumeId: seriesVolumes.id,
        volumeLabel: seriesVolumes.label,
        volumeTitle: seriesVolumes.title,
        bookId: seriesMatchQueue.bookId,
        bookTitle: schema.bookMetadata.title,
        score: seriesMatchQueue.score,
        reason: seriesMatchQueue.reason,
      })
      .from(seriesMatchQueue)
      .innerJoin(seriesVolumes, eq(seriesVolumes.id, seriesMatchQueue.volumeId))
      .innerJoin(bookSeries, eq(bookSeries.id, seriesVolumes.seriesId))
      .leftJoin(schema.bookMetadata, eq(schema.bookMetadata.bookId, seriesMatchQueue.bookId))
      .where(and(eq(seriesMatchQueue.status, 'pending'), seriesId !== undefined ? eq(seriesVolumes.seriesId, seriesId) : undefined))
      .orderBy(asc(bookSeries.name), asc(seriesVolumes.position))
      .limit(500);
  }

  async findMatch(matchId: number) {
    const [row] = await this.db.select().from(seriesMatchQueue).where(eq(seriesMatchQueue.id, matchId));
    return row ?? null;
  }

  async resolveMatch(matchId: number, status: 'accepted' | 'rejected'): Promise<void> {
    await this.db.update(seriesMatchQueue).set({ status, resolvedAt: new Date() }).where(eq(seriesMatchQueue.id, matchId));
  }

  async updateSeries(seriesId: number, patch: Partial<typeof bookSeries.$inferInsert>): Promise<void> {
    await this.db.update(bookSeries).set(patch).where(eq(bookSeries.id, seriesId));
  }

  /** Series not looked at since `before`, never looked at first. */
  async seriesDue(before: Date, limit: number, onlyIds?: number[]): Promise<SeriesRow[]> {
    return this.db
      .select()
      .from(bookSeries)
      .where(
        and(
          or(isNull(bookSeries.catalogCheckedAt), lt(bookSeries.catalogCheckedAt, before)),
          onlyIds ? (onlyIds.length ? inArray(bookSeries.id, onlyIds) : sql`false`) : undefined,
        ),
      )
      .orderBy(sql`${bookSeries.catalogCheckedAt} asc nulls first`)
      .limit(limit);
  }
}
