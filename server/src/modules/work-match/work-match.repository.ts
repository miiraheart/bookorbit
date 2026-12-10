import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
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
  /** The most content files the book holds in one format; above one, its title may be a track's. Absent: one. */
  fileCount?: number;
  linkGroupId: number | null;
}

/** A shorter surname cannot use the trigram index, so it only ever matches through an ISBN or provider id. */
const MIN_PROBE_SURNAME_LENGTH = 3;
/** Books one surname may bring in; more than twice the shelf's most prolific author. */
const SURNAME_PROBE_LIMIT = 200;
/** Books one typed title may bring in; the exact title is checked afterwards. */
const TITLE_PROBE_LIMIT = 50;

const PROVIDER_ENTRIES = Object.entries(PROVIDER_ID_COLUMNS) as [string, ProviderIdColumn][];

@Injectable()
export class WorkMatchRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Books sharing an ISBN, a provider id, an author surname or, for a title typed with no author,
   * the title's words with the probe. Each key is its own indexed lookup of book ids, joined by
   * UNION, so no key makes the query read the whole shelf.
   */
  async findCandidates(probe: WorkProbe, visibility: WorkVisibility): Promise<WorkBookRow[]> {
    const byMetadata = (match: SQL) => sql`SELECT ${bookMetadata.bookId} FROM ${bookMetadata} WHERE ${match}`;
    const keys: SQL[] = [];
    if (probe.isbn13s.length) keys.push(byMetadata(inArray(bookMetadata.isbn13, probe.isbn13s)));
    if (probe.isbn10s.length) keys.push(byMetadata(inArray(bookMetadata.isbn10, probe.isbn10s)));
    for (const [column, ids] of probe.providerIds) keys.push(byMetadata(inArray(bookMetadata[column], ids)));
    const surnames = probe.surnames.filter((surname) => surname.length >= MIN_PROBE_SURNAME_LENGTH);
    if (surnames.length) {
      // Each surname as a whole word, riding the unaccent trigram index on author names, then the
      // author index on book_authors (as an array, which keeps the planner off a hash join that reads
      // book_authors whole once per surname), and at most SURNAME_PROBE_LIMIT books per surname, so
      // a common one never reads the shelf. The exact surname is checked afterwards.
      const probed = sql.join(
        surnames.map((surname) => sql`${surname}`),
        sql`, `,
      );
      keys.push(sql`SELECT named.book_id FROM unnest(ARRAY[${probed}]::text[]) AS probe(surname)
        CROSS JOIN LATERAL (
          SELECT ${bookAuthors.bookId} AS book_id
          FROM ${bookAuthors}
          WHERE ${bookAuthors.authorId} = ANY (ARRAY(
            SELECT ${authors.id} FROM ${authors}
            WHERE public.bookorbit_unaccent(${authors.name}) ~* ('\\m' || public.bookorbit_unaccent(probe.surname) || '\\M')
          ))
          ORDER BY ${bookAuthors.bookId}
          LIMIT ${SURNAME_PROBE_LIMIT}
        ) AS named`);
    }
    if (probe.titles?.length) {
      const patterns = sql.join(
        probe.titles.map((pattern) => sql`${pattern}`),
        sql`, `,
      );
      keys.push(sql`SELECT titled.book_id FROM unnest(ARRAY[${patterns}]::text[]) AS probe(pattern)
        CROSS JOIN LATERAL (
          SELECT ${bookMetadata.bookId} AS book_id
          FROM ${bookMetadata}
          WHERE public.bookorbit_unaccent(${bookMetadata.title}) ILIKE public.bookorbit_unaccent(probe.pattern)
          ORDER BY length(${bookMetadata.title}), ${bookMetadata.bookId}
          LIMIT ${TITLE_PROBE_LIMIT}
        ) AS titled`);
    }
    if (keys.length === 0) return [];
    return this.selectBooks(sql`${books.id} IN (${sql.join(keys, sql` UNION `)})`, visibility);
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
    const fileCount = sql<number | null>`(
      SELECT max(per_format.files) FROM (
        SELECT count(*)::int AS files
        FROM ${bookFiles}
        WHERE ${bookFiles.bookId} = ${books.id} AND ${bookFiles.role} = 'content'
        GROUP BY lower(${bookFiles.format})
      ) AS per_format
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
        fileCount,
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
        fileCount: row.fileCount ?? 1,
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
