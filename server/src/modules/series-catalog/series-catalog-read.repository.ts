import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { ContentFilterRules, SeriesCatalogEntryKind, SeriesCatalogEntryView, SeriesReleasePrecision } from '@bookorbit/types';

import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  bookMetadata,
  books,
  bookSeries,
  bookSeriesMemberships,
  seriesCatalogEntries,
  seriesCatalogEntryIsbns,
  seriesCatalogLinks,
  userBookStatus,
} from '../../db/schema';
import type { CatalogLinkState } from './catalog-summary';
import { CATALOG_PROVIDER } from './series-catalog.repository';

type Db = NodePgDatabase<typeof schema>;

export interface CatalogState {
  seriesName: string;
  /** Null when no read has settled anything yet, a failed first read included. */
  linkState: CatalogLinkState | null;
  checkedAt: Date | null;
}

export interface SeriesMember {
  bookId: number;
  libraryId: number;
  seriesIndex: string | null;
  seriesUnit: string | null;
  folderPath: string;
}

/** Books one title may bring in; which of them is the book is judged afterwards. */
const TITLED_LIMIT = 20;

/** What the full series page reads. Provider facts are global; every read of books is scoped to the reader. */
@Injectable()
export class SeriesCatalogReadRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async state(seriesId: number): Promise<CatalogState | null> {
    const [row] = await this.db
      .select({
        seriesName: bookSeries.name,
        linkState: seriesCatalogLinks.linkState,
        linkSource: seriesCatalogLinks.linkSource,
        checkedAt: seriesCatalogLinks.fetchedAt,
      })
      .from(bookSeries)
      .leftJoin(seriesCatalogLinks, and(eq(seriesCatalogLinks.seriesId, bookSeries.id), eq(seriesCatalogLinks.provider, CATALOG_PROVIDER)))
      .where(eq(bookSeries.id, seriesId));
    if (!row) return null;
    // A first read that failed leaves a `not_found` row that no answer stands behind.
    const settled = row.linkState !== 'not_found' || row.checkedAt !== null || row.linkSource === 'manual';
    return { seriesName: row.seriesName, linkState: settled ? (row.linkState as CatalogLinkState | null) : null, checkedAt: row.checkedAt };
  }

  /** The books the provider lists now, each with the ISBNs it is known by. */
  async entries(seriesId: number): Promise<{ entry: SeriesCatalogEntryView; isbn13s: string[] }[]> {
    const rows = await this.db
      .select({
        id: seriesCatalogEntries.id,
        providerBookId: seriesCatalogEntries.providerBookId,
        slug: seriesCatalogEntries.providerSlug,
        title: seriesCatalogEntries.title,
        authors: seriesCatalogEntries.authors,
        coverUrl: seriesCatalogEntries.coverUrl,
        position: seriesCatalogEntries.position,
        kind: seriesCatalogEntries.kind,
        releaseDate: seriesCatalogEntries.releaseDate,
        releasePrecision: seriesCatalogEntries.releasePrecision,
        isbn13s: sql<string[] | null>`(
          SELECT array_agg(${seriesCatalogEntryIsbns.isbn13} ORDER BY ${seriesCatalogEntryIsbns.isbn13})
          FROM ${seriesCatalogEntryIsbns}
          WHERE ${seriesCatalogEntryIsbns.entryId} = ${seriesCatalogEntries.id}
        )`,
      })
      .from(seriesCatalogEntries)
      .where(
        and(eq(seriesCatalogEntries.seriesId, seriesId), eq(seriesCatalogEntries.provider, CATALOG_PROVIDER), isNull(seriesCatalogEntries.goneAt)),
      )
      .orderBy(asc(seriesCatalogEntries.id));
    return rows.map(({ isbn13s, kind, releasePrecision, ...row }) => ({
      entry: {
        ...row,
        isbn13: isbn13s?.[0] ?? null,
        kind: kind as SeriesCatalogEntryKind,
        releasePrecision: releasePrecision as SeriesReleasePrecision,
      },
      isbn13s: isbn13s ?? [],
    }));
  }

  /** The series' books this reader can see. */
  async members(seriesId: number, libraryIds: number[], contentFilters?: ContentFilterRules): Promise<SeriesMember[]> {
    if (libraryIds.length === 0) return [];
    return this.db
      .select({
        bookId: books.id,
        libraryId: books.libraryId,
        seriesIndex: bookSeriesMemberships.seriesIndex,
        seriesUnit: bookSeriesMemberships.seriesUnit,
        folderPath: books.folderPath,
      })
      .from(bookSeriesMemberships)
      .innerJoin(books, eq(books.id, bookSeriesMemberships.bookId))
      .where(and(eq(bookSeriesMemberships.seriesId, seriesId), this.visible(libraryIds, contentFilters)))
      .orderBy(asc(books.id));
  }

  /**
   * Books the reader can see whose title starts like one of these patterns (`titleProbePattern`). Each
   * pattern is its own lookup on the title's trigram index, so the shelf is never read whole.
   */
  async titledBookIds(patterns: string[], libraryIds: number[], contentFilters?: ContentFilterRules): Promise<number[]> {
    if (patterns.length === 0 || libraryIds.length === 0) return [];
    const probed = sql.join(
      patterns.map((pattern) => sql`${pattern}`),
      sql`, `,
    );
    const { rows } = await this.db.execute<{ book_id: number }>(sql`
      SELECT DISTINCT titled.book_id FROM unnest(ARRAY[${probed}]::text[]) AS probe(pattern)
      CROSS JOIN LATERAL (
        SELECT ${books.id} AS book_id
        FROM ${books} INNER JOIN ${bookMetadata} ON ${bookMetadata.bookId} = ${books.id}
        WHERE public.bookorbit_unaccent(${bookMetadata.title}) ILIKE public.bookorbit_unaccent(probe.pattern)
          AND ${this.visible(libraryIds, contentFilters)}
        ORDER BY length(${bookMetadata.title}), ${books.id}
        LIMIT ${TITLED_LIMIT}
      ) AS titled`);
    return rows.map((row) => Number(row.book_id));
  }

  private visible(libraryIds: number[], contentFilters?: ContentFilterRules): SQL {
    const filters = contentFilters ? buildContentFilterClauses(contentFilters, this.db) : [];
    return and(inArray(books.libraryId, libraryIds), eq(books.status, 'present'), ...filters)!;
  }

  /** Which of these books the reader has finished. */
  async readBookIds(userId: number, bookIds: number[]): Promise<Set<number>> {
    if (bookIds.length === 0) return new Set();
    const rows = await this.db
      .select({ bookId: userBookStatus.bookId })
      .from(userBookStatus)
      .where(and(eq(userBookStatus.userId, userId), eq(userBookStatus.status, 'read'), inArray(userBookStatus.bookId, bookIds)));
    return new Set(rows.map((row) => row.bookId));
  }
}
