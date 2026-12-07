import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { ContentFilterRules } from '@bookorbit/types';

import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { PROVIDER_ID_COLUMNS, type ProviderIdColumn, type WorkProbe } from './work-match-keys';

type Db = NodePgDatabase<typeof schema>;

const { authors, bookAuthors, bookFiles, bookLinks, bookMetadata, books } = schema;

/**
 * Which books a lookup may return. Null is the system's view (an import, a backfill): every
 * present book. Otherwise the libraries the viewer reaches (null: all of them) and, when given,
 * the content filters that hide books inside those libraries.
 */
export type WorkVisibility = { libraryIds: number[] | null; contentFilters?: ContentFilterRules | null } | null;

/** One present book as the matcher sees it. */
export interface WorkBookRow {
  bookId: number;
  libraryId: number;
  title: string | null;
  subtitle: string | null;
  authors: string[];
  language: string | null;
  abridged: boolean;
  isbn10: string | null;
  isbn13: string | null;
  providerIds: { provider: string; id: string | null }[];
  /** Lower-cased formats of the book's content files. */
  formats: string[];
  linkGroupId: number | null;
}

const PROVIDER_ENTRIES = Object.entries(PROVIDER_ID_COLUMNS) as [string, ProviderIdColumn][];

@Injectable()
export class WorkMatchRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Books sharing an ISBN, a provider id or an author surname with the probe. */
  async findCandidates(probe: WorkProbe, visibility: WorkVisibility): Promise<WorkBookRow[]> {
    const keys: SQL[] = [];
    if (probe.isbn13s.length) keys.push(inArray(bookMetadata.isbn13, probe.isbn13s));
    if (probe.isbn10s.length) keys.push(inArray(bookMetadata.isbn10, probe.isbn10s));
    for (const [column, ids] of probe.providerIds) keys.push(inArray(bookMetadata[column], ids));
    if (probe.surnames.length) {
      // Rides the unaccent trigram index on author names; the exact surname is checked afterwards.
      const named = or(...probe.surnames.map((surname) => sql`public.bookorbit_unaccent(${authors.name}) ILIKE ${`%${surname}%`}`))!;
      keys.push(
        inArray(
          books.id,
          this.db.select({ bookId: bookAuthors.bookId }).from(bookAuthors).innerJoin(authors, eq(authors.id, bookAuthors.authorId)).where(named),
        ),
      );
    }
    if (keys.length === 0) return [];
    return this.selectBooks(or(...keys)!, visibility);
  }

  /** The given books, for an identity that starts from a record. */
  findBooks(bookIds: number[], visibility: WorkVisibility): Promise<WorkBookRow[]> {
    if (bookIds.length === 0) return Promise.resolve([]);
    return this.selectBooks(inArray(books.id, bookIds), visibility);
  }

  /** Every member of the given link groups. */
  findLinkMembers(groupIds: number[], visibility: WorkVisibility): Promise<WorkBookRow[]> {
    if (groupIds.length === 0) return Promise.resolve([]);
    return this.selectBooks(inArray(bookLinks.groupId, groupIds), visibility);
  }

  private async selectBooks(match: SQL, visibility: WorkVisibility): Promise<WorkBookRow[]> {
    const scope = this.visibilityClauses(visibility);
    if (scope === null) return [];

    const authorNames = sql<string[] | null>`(
      SELECT array_agg(${authors.name} ORDER BY ${bookAuthors.displayOrder}, ${authors.id})
      FROM ${bookAuthors} INNER JOIN ${authors} ON ${authors.id} = ${bookAuthors.authorId}
      WHERE ${bookAuthors.bookId} = ${books.id}
    )`;
    const formats = sql<string[] | null>`(
      SELECT array_agg(DISTINCT lower(${bookFiles.format}))
      FROM ${bookFiles}
      WHERE ${bookFiles.bookId} = ${books.id} AND ${bookFiles.role} = 'content' AND ${bookFiles.format} IS NOT NULL
    )`;
    const providerColumns = Object.fromEntries(PROVIDER_ENTRIES.map(([provider, column]) => [provider, bookMetadata[column]]));

    const rows = await this.db
      .select({
        bookId: books.id,
        libraryId: books.libraryId,
        title: bookMetadata.title,
        subtitle: bookMetadata.subtitle,
        language: bookMetadata.language,
        abridged: bookMetadata.abridged,
        isbn10: bookMetadata.isbn10,
        isbn13: bookMetadata.isbn13,
        linkGroupId: bookLinks.groupId,
        authors: authorNames,
        formats,
        ...providerColumns,
      })
      .from(books)
      .leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .leftJoin(bookLinks, eq(bookLinks.bookId, books.id))
      .where(and(match, eq(books.status, 'present'), ...scope));

    return rows.map((row) => {
      const values = row as unknown as Record<string, string | null>;
      return {
        bookId: row.bookId,
        libraryId: row.libraryId,
        title: row.title,
        subtitle: row.subtitle,
        authors: row.authors ?? [],
        language: row.language,
        abridged: row.abridged ?? false,
        isbn10: row.isbn10,
        isbn13: row.isbn13,
        providerIds: PROVIDER_ENTRIES.map(([provider]) => ({ provider, id: values[provider] ?? null })).filter((entry) => entry.id),
        formats: row.formats ?? [],
        linkGroupId: row.linkGroupId,
      };
    });
  }

  /** Null when the viewer can see nothing at all, so no query is worth running. */
  private visibilityClauses(visibility: WorkVisibility): SQL[] | null {
    if (visibility === null) return [];
    if (visibility.libraryIds !== null && visibility.libraryIds.length === 0) return null;
    const clauses: SQL[] = [];
    if (visibility.libraryIds !== null) clauses.push(inArray(books.libraryId, visibility.libraryIds));
    if (visibility.contentFilters) clauses.push(...buildContentFilterClauses(visibility.contentFilters, this.db));
    return clauses;
  }
}
