import { Inject, Injectable } from '@nestjs/common';
import { SQL, and, asc, count, eq, inArray, isNull, or } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import type { ContentFilterRules } from '@bookorbit/types';
import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { bookMetadata, books, bookSeries, bookSeriesMemberships } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

type Scope = { libraryIds: number[]; contentFilters?: ContentFilterRules };

export type UnnumberedMemberRow = { bookId: number; title: string | null; folderPath: string; seriesId: number; seriesName: string };

/** Series positions that are missing: read only books the asker may see, in the volume line. */
@Injectable()
export class SeriesNumberingRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async findUnnumberedInSeries(
    params: Scope & { seriesId: number; limit: number; offset: number },
  ): Promise<{ rows: UnnumberedMemberRow[]; total: number }> {
    const where = and(eq(bookSeriesMemberships.seriesId, params.seriesId), ...this.unnumbered(), ...this.visible(params));
    const [rows, [totalRow]] = await Promise.all([
      this.selectRows().where(where).orderBy(asc(bookMetadata.title), asc(books.id)).limit(params.limit).offset(params.offset),
      this.db.select({ total: count() }).from(bookSeriesMemberships).innerJoin(books, eq(books.id, bookSeriesMemberships.bookId)).where(where),
    ]);
    return { rows, total: Number(totalRow?.total ?? 0) };
  }

  /** The book's series without a position, or null when the asker cannot see the book. */
  async findUnnumberedForBook(params: Scope & { bookId: number }): Promise<UnnumberedMemberRow[] | null> {
    const [visible] = await this.db
      .select({ id: books.id })
      .from(books)
      .where(and(eq(books.id, params.bookId), ...this.visible(params)));
    if (!visible) return null;
    return this.selectRows()
      .where(and(eq(bookSeriesMemberships.bookId, params.bookId), ...this.unnumbered()))
      .orderBy(asc(bookSeriesMemberships.displayOrder));
  }

  /** The asked books the asker may see that are still in the series without a position. */
  async findStillUnnumbered(params: Scope & { seriesId: number; bookIds: number[] }): Promise<Set<number>> {
    if (params.bookIds.length === 0) return new Set();
    const rows = await this.db
      .select({ bookId: bookSeriesMemberships.bookId })
      .from(bookSeriesMemberships)
      .innerJoin(books, eq(books.id, bookSeriesMemberships.bookId))
      .where(
        and(
          eq(bookSeriesMemberships.seriesId, params.seriesId),
          inArray(bookSeriesMemberships.bookId, params.bookIds),
          ...this.unnumbered(),
          ...this.visible(params),
        ),
      );
    return new Set(rows.map((row) => row.bookId));
  }

  private selectRows() {
    return this.db
      .select({
        bookId: books.id,
        title: bookMetadata.title,
        folderPath: books.folderPath,
        seriesId: bookSeriesMemberships.seriesId,
        seriesName: bookSeries.name,
      })
      .from(bookSeriesMemberships)
      .innerJoin(books, eq(books.id, bookSeriesMemberships.bookId))
      .innerJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .innerJoin(bookSeries, eq(bookSeries.id, bookSeriesMemberships.seriesId))
      .$dynamic();
  }

  private unnumbered(): SQL[] {
    return [isNull(bookSeriesMemberships.seriesIndex), or(isNull(bookSeriesMemberships.seriesUnit), eq(bookSeriesMemberships.seriesUnit, 'volume'))!];
  }

  private visible(scope: Scope): SQL[] {
    return [inArray(books.libraryId, scope.libraryIds), ...(scope.contentFilters ? buildContentFilterClauses(scope.contentFilters, this.db) : [])];
  }
}
