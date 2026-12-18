import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  READING_ORDER_FINISHED_STATUSES,
  READING_ORDER_IN_PROGRESS_STATUSES,
  type ContentFilterRules,
  type SeriesIndex,
  type SeriesReadingOrderMove,
  type SeriesUnit,
} from '@bookorbit/types';

import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';
import { seriesIndexSortKey } from '../../common/utils/series-index-sql.utils';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { bookMetadata, books, bookSeriesMemberships, seriesReadingOrder, userBookStatus } from '../../db/schema';
import { readingOrderBy, type ReadingMovesBySeries } from './utils/reading-order-sql';

type Db = NodePgDatabase<typeof schema>;

/** How far down a series the reading line is read; the same bound as the series ladder. */
const READING_LINE_LIMIT = 400;

/** One volume of a series as this reader sees it, in their reading order. */
export interface ReadingLineRow {
  bookId: number;
  title: string | null;
  seriesIndex: string | null;
  unit: SeriesUnit | null;
  volumeIndex: string | null;
  status: string | null;
}

@Injectable()
export class SeriesReadingOrderRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async findMoves(userId: number, seriesIds: number[]): Promise<Map<number, SeriesReadingOrderMove[]>> {
    const result = new Map<number, SeriesReadingOrderMove[]>();
    if (seriesIds.length === 0) return result;
    const rows = await this.db
      .select({ seriesId: seriesReadingOrder.seriesId, position: seriesReadingOrder.position, readAfter: seriesReadingOrder.readAfter })
      .from(seriesReadingOrder)
      .where(and(eq(seriesReadingOrder.userId, userId), inArray(seriesReadingOrder.seriesId, seriesIds)));
    for (const row of rows) {
      const list = result.get(row.seriesId) ?? [];
      list.push({ position: row.position, readAfter: row.readAfter });
      result.set(row.seriesId, list);
    }
    return result;
  }

  async saveMove(userId: number, seriesId: number, position: SeriesIndex, readAfter: SeriesIndex | null): Promise<void> {
    await this.db
      .insert(seriesReadingOrder)
      .values({ userId, seriesId, position, readAfter })
      .onConflictDoUpdate({
        target: [seriesReadingOrder.userId, seriesReadingOrder.seriesId, seriesReadingOrder.position],
        set: { readAfter, updatedAt: new Date() },
      });
  }

  async clearMove(userId: number, seriesId: number, position: SeriesIndex): Promise<void> {
    await this.db
      .delete(seriesReadingOrder)
      .where(and(eq(seriesReadingOrder.userId, userId), eq(seriesReadingOrder.seriesId, seriesId), eq(seriesReadingOrder.position, position)));
  }

  /** The books of each series this reader can see, in their reading order, with their read state. */
  async findReadingLines(params: {
    seriesIds: number[];
    userId: number;
    libraryIds: number[];
    moves: ReadingMovesBySeries;
    contentFilters?: ContentFilterRules;
  }): Promise<Map<number, ReadingLineRow[]>> {
    const result = new Map<number, ReadingLineRow[]>();
    if (params.seriesIds.length === 0 || params.libraryIds.length === 0) return result;
    const filterClauses = params.contentFilters ? buildContentFilterClauses(params.contentFilters, this.db) : [];
    const order = sql.join(
      [
        ...readingOrderBy(
          params.moves,
          {
            seriesId: bookSeriesMemberships.seriesId,
            index: bookSeriesMemberships.seriesIndex,
            unit: bookSeriesMemberships.seriesUnit,
            volume: bookSeriesMemberships.seriesVolumeIndex,
          },
          'ASC',
        ),
        sql`${books.id} ASC`,
      ],
      sql`, `,
    );
    const ranked = this.db
      .select({
        seriesId: bookSeriesMemberships.seriesId,
        bookId: books.id,
        title: bookMetadata.title,
        seriesIndex: bookSeriesMemberships.seriesIndex,
        unit: bookSeriesMemberships.seriesUnit,
        volumeIndex: bookSeriesMemberships.seriesVolumeIndex,
        status: userBookStatus.status,
        rank: sql<number>`row_number() over (partition by ${bookSeriesMemberships.seriesId} order by ${order})`.as('rank'),
      })
      .from(books)
      .innerJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .innerJoin(bookSeriesMemberships, eq(bookSeriesMemberships.bookId, books.id))
      .leftJoin(userBookStatus, and(eq(userBookStatus.bookId, books.id), eq(userBookStatus.userId, params.userId)))
      .where(and(inArray(bookSeriesMemberships.seriesId, params.seriesIds), inArray(books.libraryId, params.libraryIds), ...filterClauses))
      .as('reading_line');
    const rows = await this.db
      .select()
      .from(ranked)
      .where(sql`${ranked.rank} <= ${READING_LINE_LIMIT}`)
      .orderBy(ranked.seriesId, ranked.rank);
    for (const row of rows) {
      if (row.seriesId == null) continue;
      const line = result.get(row.seriesId) ?? [];
      line.push({
        bookId: row.bookId,
        title: row.title,
        seriesIndex: row.seriesIndex,
        unit: row.unit,
        volumeIndex: row.volumeIndex,
        status: row.status,
      });
      result.set(row.seriesId, line);
    }
    return result;
  }

  /**
   * The book to open next in each series, in this reader's order: the one in progress, else the first
   * not finished. Copies of one book (an ebook and its audiobook at the same number) count as one,
   * finished when either is. One row per series, so a page of the series list costs one query.
   */
  async findNextInReadingOrder(params: {
    seriesIds: number[];
    userId: number;
    libraryIds: number[];
    moves: ReadingMovesBySeries;
    contentFilters?: ContentFilterRules;
  }): Promise<Map<number, ReadingLineRow>> {
    const result = new Map<number, ReadingLineRow>();
    if (params.seriesIds.length === 0 || params.libraryIds.length === 0) return result;
    const filterClauses = params.contentFilters ? buildContentFilterClauses(params.contentFilters, this.db) : [];
    const progress = sql<number>`(CASE WHEN ${userBookStatus.status} IN (${sql.join(
      READING_ORDER_FINISHED_STATUSES.map((status) => sql`${status}`),
      sql`, `,
    )}) THEN 2 WHEN ${userBookStatus.status} IN (${sql.join(
      READING_ORDER_IN_PROGRESS_STATUSES.map((status) => sql`${status}`),
      sql`, `,
    )}) THEN 1 ELSE 0 END)`;
    const copyOf = sql`COALESCE(
      (CASE WHEN ${bookSeriesMemberships.seriesUnit} IN ('chapter', 'issue') THEN 'c' ELSE 'v' END)
        || ':' || COALESCE(${bookSeriesMemberships.seriesVolumeIndex}::text, '')
        || ':' || array_to_string(${seriesIndexSortKey(bookSeriesMemberships.seriesIndex)}, ','),
      'book:' || ${books.id}::text
    )`;
    const line = this.db
      .select({
        seriesId: bookSeriesMemberships.seriesId,
        bookId: books.id,
        title: bookMetadata.title,
        seriesIndex: bookSeriesMemberships.seriesIndex,
        unit: bookSeriesMemberships.seriesUnit,
        volumeIndex: bookSeriesMemberships.seriesVolumeIndex,
        status: userBookStatus.status,
        best: sql<number>`max(${progress}) over (partition by ${bookSeriesMemberships.seriesId}, ${copyOf})`.as('best'),
      })
      .from(books)
      .innerJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .innerJoin(bookSeriesMemberships, eq(bookSeriesMemberships.bookId, books.id))
      .leftJoin(userBookStatus, and(eq(userBookStatus.bookId, books.id), eq(userBookStatus.userId, params.userId)))
      .where(and(inArray(bookSeriesMemberships.seriesId, params.seriesIds), inArray(books.libraryId, params.libraryIds), ...filterClauses))
      .as('series_line');
    const rows = await this.db
      .selectDistinctOn([line.seriesId])
      .from(line)
      .where(sql`${line.best} < 2`)
      .orderBy(
        line.seriesId,
        sql`(${line.best} = 1) DESC`,
        ...readingOrderBy(params.moves, { seriesId: line.seriesId, index: line.seriesIndex, unit: line.unit, volume: line.volumeIndex }, 'ASC'),
        sql`${line.bookId} ASC`,
      );
    for (const row of rows) {
      if (row.seriesId == null) continue;
      result.set(row.seriesId, {
        bookId: row.bookId,
        title: row.title,
        seriesIndex: row.seriesIndex,
        unit: row.unit,
        volumeIndex: row.volumeIndex,
        status: row.status,
      });
    }
    return result;
  }
}
