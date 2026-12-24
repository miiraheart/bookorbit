import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, lte, notInArray, or, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  books,
  bookSeries,
  bookSeriesMemberships,
  seriesCatalogEntries,
  seriesCatalogEntryIsbns,
  seriesCatalogLinks,
  type SeriesCatalogCandidate,
} from '../../db/schema';
import type { CatalogColumns, CatalogLinkState } from './catalog-summary';
import type { CatalogEntryDraft } from './hardcover-catalog';

type Db = NodePgDatabase<typeof schema>;

export const CATALOG_PROVIDER = 'hardcover';

/** A link as the job and the picker read it. */
export interface CatalogLink {
  seriesId: number;
  seriesName: string;
  providerSeriesId: string | null;
  linkSource: 'auto' | 'manual';
  linkState: CatalogLinkState;
  candidates: SeriesCatalogCandidate[];
}

/** A series waiting for a person to pick its provider series. */
export interface AmbiguousSeries {
  seriesId: number;
  seriesName: string;
  candidates: SeriesCatalogCandidate[];
}

/** The series holds a book in one of these libraries. */
function holdsBookIn(seriesId: AnyPgColumn, libraryIds: number[]) {
  return sql`EXISTS (SELECT 1 FROM ${bookSeriesMemberships} m JOIN ${books} b ON b.id = m.book_id WHERE m.series_id = ${seriesId} AND b.library_id IN ${libraryIds})`;
}

function finishedValue(finished: boolean | null): 'unknown' | 'yes' | 'no' {
  if (finished === null) return 'unknown';
  return finished ? 'yes' : 'no';
}

/** Everything the catalogue stores per series: its link, its entries and the columns on the series row. */
@Injectable()
export class SeriesCatalogRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Series due a read, oldest first: never read, or past their next refresh, and holding at least one
   * book in some library. A series waiting for a person (ambiguous) is never due.
   */
  async dueSeriesIds(now: Date, limit: number): Promise<number[]> {
    const rows = await this.db
      .select({ id: bookSeries.id })
      .from(bookSeries)
      .leftJoin(seriesCatalogLinks, and(eq(seriesCatalogLinks.seriesId, bookSeries.id), eq(seriesCatalogLinks.provider, CATALOG_PROVIDER)))
      .where(
        and(
          sql`EXISTS (SELECT 1 FROM ${bookSeriesMemberships} m JOIN ${books} b ON b.id = m.book_id WHERE m.series_id = ${bookSeries.id} AND b.status = 'present')`,
          or(isNull(seriesCatalogLinks.id), lte(seriesCatalogLinks.nextRefreshAt, now)),
        ),
      )
      .orderBy(sql`${seriesCatalogLinks.nextRefreshAt} ASC NULLS FIRST`, asc(bookSeries.id))
      .limit(limit);
    return rows.map((row) => row.id);
  }

  async findLink(seriesId: number): Promise<CatalogLink | null> {
    const [row] = await this.db
      .select({
        seriesId: bookSeries.id,
        seriesName: bookSeries.name,
        providerSeriesId: seriesCatalogLinks.providerSeriesId,
        linkSource: seriesCatalogLinks.linkSource,
        linkState: seriesCatalogLinks.linkState,
        candidates: seriesCatalogLinks.candidates,
      })
      .from(bookSeries)
      .leftJoin(seriesCatalogLinks, and(eq(seriesCatalogLinks.seriesId, bookSeries.id), eq(seriesCatalogLinks.provider, CATALOG_PROVIDER)))
      .where(eq(bookSeries.id, seriesId))
      .limit(1);
    if (!row) return null;
    return {
      seriesId: row.seriesId,
      seriesName: row.seriesName,
      providerSeriesId: row.providerSeriesId ?? null,
      linkSource: (row.linkSource ?? 'auto') as 'auto' | 'manual',
      linkState: (row.linkState ?? 'not_found') as CatalogLinkState,
      candidates: row.candidates ?? [],
    };
  }

  /** Writes the link as the job or a person left it; a manual link is only ever replaced by another manual one. */
  async saveLink(
    seriesId: number,
    link: {
      state: CatalogLinkState;
      providerSeriesId: string | null;
      providerSlug: string | null;
      candidates: SeriesCatalogCandidate[] | null;
      finished: boolean | null;
      nextRefreshAt: Date | null;
      errorCode: string | null;
      fetched: boolean;
      manualBy?: number;
    },
  ): Promise<void> {
    const values = {
      linkState: link.state,
      providerSeriesId: link.providerSeriesId,
      providerSlug: link.providerSlug,
      candidates: link.candidates,
      seriesFinished: finishedValue(link.finished),
      nextRefreshAt: link.nextRefreshAt,
      lastErrorCode: link.errorCode,
      ...(link.fetched ? { fetchedAt: new Date() } : {}),
      ...(link.manualBy !== undefined ? { linkSource: 'manual', linkedByUserId: link.manualBy } : {}),
    };
    await this.db.transaction(async (tx) => {
      if (link.manualBy !== undefined) await this.forgetOtherSeries(tx, seriesId, link.providerSeriesId);
      await tx
        .insert(seriesCatalogLinks)
        .values({ seriesId, provider: CATALOG_PROVIDER, ...values })
        .onConflictDoUpdate({
          target: [seriesCatalogLinks.seriesId, seriesCatalogLinks.provider],
          set: { ...values, updatedAt: new Date() },
          ...(link.manualBy === undefined ? { setWhere: eq(seriesCatalogLinks.linkSource, 'auto') } : {}),
        });
    });
  }

  /** What a read of a series a person picked changes: never the pick, and nothing when they picked another meanwhile. */
  async recordManualRead(
    seriesId: number,
    providerSeriesId: string,
    read: { providerSlug: string | null; finished: boolean | null; nextRefreshAt: Date | null },
  ): Promise<void> {
    await this.db
      .update(seriesCatalogLinks)
      .set({
        providerSlug: read.providerSlug,
        seriesFinished: finishedValue(read.finished),
        nextRefreshAt: read.nextRefreshAt,
        lastErrorCode: null,
        fetchedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(seriesCatalogLinks.seriesId, seriesId),
          eq(seriesCatalogLinks.provider, CATALOG_PROVIDER),
          eq(seriesCatalogLinks.linkSource, 'manual'),
          eq(seriesCatalogLinks.providerSeriesId, providerSeriesId),
        ),
      );
  }

  /** A person picked another series, or none: the books read for the one before are not this series'. */
  private async forgetOtherSeries(tx: Pick<Db, 'select' | 'delete' | 'update'>, seriesId: number, providerSeriesId: string | null): Promise<void> {
    const [before] = await tx
      .select({ providerSeriesId: seriesCatalogLinks.providerSeriesId })
      .from(seriesCatalogLinks)
      .where(and(eq(seriesCatalogLinks.seriesId, seriesId), eq(seriesCatalogLinks.provider, CATALOG_PROVIDER)));
    if (!before || before.providerSeriesId === providerSeriesId) return;
    await tx
      .delete(seriesCatalogEntries)
      .where(and(eq(seriesCatalogEntries.seriesId, seriesId), eq(seriesCatalogEntries.provider, CATALOG_PROVIDER)));
    await tx
      .update(bookSeries)
      .set({
        catalogLastReleasedPosition: null,
        catalogReleasedMainCount: null,
        catalogAnnouncedCount: null,
        catalogNextReleaseDate: null,
        catalogRefreshedAt: null,
      })
      .where(eq(bookSeries.id, seriesId));
  }

  async reschedule(seriesId: number, at: Date): Promise<void> {
    await this.db
      .update(seriesCatalogLinks)
      .set({ nextRefreshAt: at, updatedAt: new Date() })
      .where(and(eq(seriesCatalogLinks.seriesId, seriesId), eq(seriesCatalogLinks.provider, CATALOG_PROVIDER)));
  }

  /** Records only the failure of a read, keeping the link and the data of the last good one. */
  async recordFailure(seriesId: number, errorCode: string, retryAt: Date): Promise<void> {
    await this.db
      .insert(seriesCatalogLinks)
      .values({ seriesId, provider: CATALOG_PROVIDER, linkState: 'not_found', lastErrorCode: errorCode, nextRefreshAt: retryAt })
      .onConflictDoUpdate({
        target: [seriesCatalogLinks.seriesId, seriesCatalogLinks.provider],
        set: { lastErrorCode: errorCode, nextRefreshAt: retryAt, updatedAt: new Date() },
      });
  }

  /**
   * Stores one full read of a series: each entry upserted, and an entry the provider no longer lists
   * marked gone only on its second miss in a row, so one partial answer never removes a book.
   */
  async writeEntries(seriesId: number, entries: readonly CatalogEntryDraft[], columns: CatalogColumns): Promise<void> {
    const now = new Date();
    await this.db.transaction(async (tx) => {
      if (entries.length > 0) {
        const stored = await tx
          .insert(seriesCatalogEntries)
          .values(
            entries.map((entry) => ({
              seriesId,
              provider: CATALOG_PROVIDER,
              providerBookId: entry.providerBookId,
              providerSlug: entry.providerSlug?.slice(0, 255) ?? null,
              title: entry.title.slice(0, 500),
              authors: entry.authors,
              coverUrl: entry.coverUrl,
              position: entry.position,
              kind: entry.kind,
              releaseDate: entry.releaseDate,
              releasePrecision: entry.releasePrecision,
            })),
          )
          .onConflictDoUpdate({
            target: [seriesCatalogEntries.seriesId, seriesCatalogEntries.provider, seriesCatalogEntries.providerBookId],
            set: {
              providerSlug: sql`excluded.provider_slug`,
              title: sql`excluded.title`,
              authors: sql`excluded.authors`,
              coverUrl: sql`excluded.cover_url`,
              position: sql`excluded.position`,
              kind: sql`excluded.kind`,
              releaseDate: sql`excluded.release_date`,
              releasePrecision: sql`excluded.release_precision`,
              lastSeenAt: now,
              missedRuns: 0,
              goneAt: null,
            },
          })
          .returning({ id: seriesCatalogEntries.id, providerBookId: seriesCatalogEntries.providerBookId });
        const isbn13sByBook = new Map(entries.map((entry) => [entry.providerBookId, entry.isbn13s]));
        const isbns = stored.flatMap((row) => (isbn13sByBook.get(row.providerBookId) ?? []).map((isbn13) => ({ entryId: row.id, isbn13 })));
        await tx.delete(seriesCatalogEntryIsbns).where(
          inArray(
            seriesCatalogEntryIsbns.entryId,
            stored.map((row) => row.id),
          ),
        );
        if (isbns.length > 0) await tx.insert(seriesCatalogEntryIsbns).values(isbns);
      }
      const seen = entries.map((entry) => entry.providerBookId);
      await tx
        .update(seriesCatalogEntries)
        .set({
          missedRuns: sql`${seriesCatalogEntries.missedRuns} + 1`,
          goneAt: sql`CASE WHEN ${seriesCatalogEntries.missedRuns} + 1 >= 2 THEN coalesce(${seriesCatalogEntries.goneAt}, now()) ELSE NULL END`,
        })
        .where(
          and(
            eq(seriesCatalogEntries.seriesId, seriesId),
            eq(seriesCatalogEntries.provider, CATALOG_PROVIDER),
            ...(seen.length > 0 ? [notInArray(seriesCatalogEntries.providerBookId, seen)] : []),
          ),
        );
      await tx
        .update(bookSeries)
        .set({
          catalogLastReleasedPosition: columns.lastReleasedPosition,
          catalogReleasedMainCount: columns.releasedMainCount,
          catalogAnnouncedCount: columns.announcedCount,
          catalogNextReleaseDate: columns.nextReleaseDate,
          catalogRefreshedAt: now,
        })
        .where(eq(bookSeries.id, seriesId));
    });
  }

  /** Series waiting for a person, among those with a book in these libraries, a page at a time by series id. */
  async ambiguous(libraryIds: number[], afterSeriesId: number, limit: number): Promise<AmbiguousSeries[]> {
    if (libraryIds.length === 0) return [];
    const rows = await this.db
      .select({ seriesId: bookSeries.id, seriesName: bookSeries.name, candidates: seriesCatalogLinks.candidates })
      .from(seriesCatalogLinks)
      .innerJoin(bookSeries, eq(bookSeries.id, seriesCatalogLinks.seriesId))
      .where(
        and(
          eq(seriesCatalogLinks.provider, CATALOG_PROVIDER),
          eq(seriesCatalogLinks.linkState, 'ambiguous'),
          gt(bookSeries.id, afterSeriesId),
          holdsBookIn(bookSeries.id, libraryIds),
        ),
      )
      .orderBy(asc(bookSeries.id))
      .limit(limit);
    return rows.map((row) => ({ seriesId: row.seriesId, seriesName: row.seriesName, candidates: row.candidates ?? [] }));
  }

  /** How many series wait for a person, for the Jobs page row. */
  async ambiguousCount(libraryIds: number[]): Promise<{ count: number; since: Date | null }> {
    if (libraryIds.length === 0) return { count: 0, since: null };
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int`, since: sql<Date | null>`min(${seriesCatalogLinks.updatedAt})` })
      .from(seriesCatalogLinks)
      .where(
        and(
          eq(seriesCatalogLinks.provider, CATALOG_PROVIDER),
          eq(seriesCatalogLinks.linkState, 'ambiguous'),
          holdsBookIn(seriesCatalogLinks.seriesId, libraryIds),
        ),
      );
    return { count: Number(row?.count ?? 0), since: row?.since ? new Date(row.since) : null };
  }

  /** Whether the series holds a book in one of these libraries, which is what lets a person edit its link. */
  async seriesInLibraries(seriesId: number, libraryIds: number[]): Promise<boolean> {
    if (libraryIds.length === 0) return false;
    const [row] = await this.db
      .select({ id: books.id })
      .from(bookSeriesMemberships)
      .innerJoin(books, eq(books.id, bookSeriesMemberships.bookId))
      .where(and(eq(bookSeriesMemberships.seriesId, seriesId), inArray(books.libraryId, libraryIds)))
      .limit(1);
    return row !== undefined;
  }
}
