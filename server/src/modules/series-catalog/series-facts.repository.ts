import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { BookRequestMediaKind, BookRequestStatus, SeriesFollowSummary } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import type { BookFacts, RequestFacts, WatchFacts } from './series-state';

type Db = NodePgDatabase<typeof schema>;

export interface MembershipFact {
  seriesId: number;
  bookId: number;
  seriesIndex: string | null;
  title: string | null;
  libraryId: number;
}

/** What the series screens read about books, requests and follows, in a few queries for many series. */
@Injectable()
export class SeriesFactsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** The series with at least one book in these libraries, and those books. */
  async memberships(libraryIds: number[], seriesIds?: number[]): Promise<MembershipFact[]> {
    if (libraryIds.length === 0) return [];
    const rows = await this.db
      .select({
        seriesId: schema.bookSeriesMemberships.seriesId,
        bookId: schema.bookSeriesMemberships.bookId,
        seriesIndex: schema.bookSeriesMemberships.seriesIndex,
        title: schema.bookMetadata.title,
        libraryId: schema.books.libraryId,
      })
      .from(schema.bookSeriesMemberships)
      .innerJoin(schema.books, eq(schema.books.id, schema.bookSeriesMemberships.bookId))
      .leftJoin(schema.bookMetadata, eq(schema.bookMetadata.bookId, schema.bookSeriesMemberships.bookId))
      .where(
        and(
          inArray(schema.books.libraryId, libraryIds),
          sql`(${schema.bookSeriesMemberships.seriesUnit} IS NULL OR ${schema.bookSeriesMemberships.seriesUnit} = 'volume')`,
          seriesIds ? (seriesIds.length ? inArray(schema.bookSeriesMemberships.seriesId, seriesIds) : sql`false`) : undefined,
        ),
      );
    return rows;
  }

  /** Each book's content formats, its library and the reader's status on it. */
  async bookFacts(userId: number, bookIds: number[]): Promise<Map<number, BookFacts & { libraryId: number }>> {
    if (bookIds.length === 0) return new Map();
    const rows = await this.db.execute<{
      book_id: number;
      library_id: number;
      formats: string[] | null;
      status: string | null;
      activity_at: Date | null;
    }>(sql`
      SELECT b.id AS book_id, b.library_id,
        ARRAY(SELECT DISTINCT lower(f.format) FROM ${schema.bookFiles} f WHERE f.book_id = b.id AND f.role = 'content' AND f.format IS NOT NULL) AS formats,
        s.status, COALESCE(s.finished_at, s.updated_at) AS activity_at
      FROM ${schema.books} b
      LEFT JOIN ${schema.userBookStatus} s ON s.book_id = b.id AND s.user_id = ${userId}
      WHERE b.id IN (${sql.join(
        bookIds.map((id) => sql`${id}`),
        sql`, `,
      )})
    `);
    return new Map(
      rows.rows.map((row) => [
        row.book_id,
        { formats: row.formats ?? [], status: row.status, activityAt: row.activity_at ? new Date(row.activity_at) : null, libraryId: row.library_id },
      ]),
    );
  }

  /** The reader's requests still alive, with what they say about the work. */
  async liveRequests(userId: number): Promise<RequestFacts[]> {
    const rows = await this.db
      .select({
        id: schema.bookRequests.id,
        title: schema.bookRequests.title,
        mediaKind: schema.bookRequests.mediaKind,
        status: schema.bookRequests.status,
        seriesName: schema.bookRequests.seriesName,
        seriesIndex: schema.bookRequests.seriesIndex,
      })
      .from(schema.bookRequests)
      .where(
        and(
          eq(schema.bookRequests.userId, userId),
          inArray(schema.bookRequests.status, ['pending', 'approved', 'searching', 'grabbed', 'downloading', 'importing', 'needs_review']),
        ),
      );
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      mediaKind: row.mediaKind as BookRequestMediaKind,
      status: row.status as BookRequestStatus,
      seriesName: row.seriesName,
      seriesIndex: row.seriesIndex === null ? null : Number(row.seriesIndex),
    }));
  }

  /** The reader's live book watches on volumes, and her series follows. */
  async follows(userId: number): Promise<{ volumes: Map<number, WatchFacts>; series: Map<number, SeriesFollowSummary> }> {
    const rows = await this.db
      .select({
        id: schema.watches.id,
        kind: schema.watches.kind,
        seriesId: schema.watches.seriesId,
        volumeId: schema.watches.volumeId,
        formats: schema.watches.formats,
        scope: schema.watches.scope,
        includeMissing: schema.watches.includeMissing,
        alertBelowWish: schema.watches.alertBelowWish,
        patienceDays: schema.watches.patienceDays,
        cutoffTiers: schema.watches.cutoffTiers,
      })
      .from(schema.watches)
      .where(and(eq(schema.watches.userId, userId), isNull(schema.watches.stoppedAt)));
    const volumes = new Map<number, WatchFacts>();
    const series = new Map<number, SeriesFollowSummary>();
    for (const row of rows) {
      if (row.kind === 'book' && row.volumeId !== null) volumes.set(row.volumeId, { watchId: row.id, formats: row.formats });
      if (row.kind === 'series' && row.seriesId !== null) {
        series.set(row.seriesId, {
          watchId: row.id,
          formats: row.formats,
          scope: row.scope,
          includeMissing: row.includeMissing,
          alertBelowWish: row.alertBelowWish,
          patienceDays: row.patienceDays,
          cutoffTiers: row.cutoffTiers,
        });
      }
    }
    return { volumes, series };
  }

  async seriesNames(seriesIds: number[]): Promise<Map<number, { name: string; authors: string[] }>> {
    if (seriesIds.length === 0) return new Map();
    const rows = await this.db.execute<{ id: number; name: string; authors: string[] | null }>(sql`
      SELECT s.id, s.name,
        ARRAY(SELECT a.name FROM ${schema.bookSeriesMemberships} m
              JOIN ${schema.bookAuthors} ba ON ba.book_id = m.book_id AND ba.display_order = 0
              JOIN ${schema.authors} a ON a.id = ba.author_id
              WHERE m.series_id = s.id GROUP BY a.name ORDER BY count(*) DESC, a.name LIMIT 6) AS authors
      FROM ${schema.bookSeries} s WHERE s.id IN (${sql.join(
        seriesIds.map((id) => sql`${id}`),
        sql`, `,
      )})
    `);
    return new Map(rows.rows.map((row) => [row.id, { name: row.name, authors: row.authors ?? [] }]));
  }
}
