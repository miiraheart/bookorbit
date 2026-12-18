import { Inject, Injectable } from '@nestjs/common';
import { eq, sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { CEFR_LEVELS, type CefrLevel } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { discoverBookLevels } from '../../db/schema';
import type { MeasuredBook } from './discover-levels';

type Db = NodePgDatabase<typeof schema>;

export interface LevelRowQuery {
  userId: number;
  /** The libraries she can see; null when she sees them all. */
  libraryIds: readonly number[] | null;
  levels: readonly CefrLevel[];
  /** Books within this many unknown words a page (or not measured for it), or over it; null for any. */
  unknown: { atMost: number } | { over: number } | null;
  /** The measuring script's genres of a tab; null for every book. */
  genres: readonly string[] | null;
  limit: number;
}

export interface StoredLevel {
  bookId: number;
  cefr: CefrLevel;
  unknownPerPage: number | null;
  pagesEst: number | null;
  genres: string[];
}

async function rows<T>(db: Db, query: SQL): Promise<T[]> {
  return ((await db.execute(query)) as unknown as { rows: T[] }).rows;
}

const list = (values: readonly (string | number)[]) =>
  sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );

/** Measured French reading levels of library books: matched on import, read for "French at my level". */
@Injectable()
export class DiscoverLevelsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Present books by the absolute path of one of their files. */
  async booksByPath(paths: readonly string[]): Promise<Map<string, number>> {
    if (paths.length === 0) return new Map();
    const found = await rows<{ path: string; bookId: number }>(
      this.db,
      sql`
        select distinct on (f.absolute_path) f.absolute_path as path, f.book_id as "bookId"
        from book_files f join books b on b.id = f.book_id and b.status = 'present'
        where f.absolute_path in (${list(paths)})
        order by f.absolute_path, f.book_id
      `,
    );
    return new Map(found.map((row) => [row.path, row.bookId]));
  }

  /** Present books by title and one author's name, case left aside; a title with several such books takes the first. */
  async booksByTitle(books: readonly Pick<MeasuredBook, 'title' | 'author'>[]): Promise<Map<string, number>> {
    if (books.length === 0) return new Map();
    const values = sql.join(
      books.map((book) => sql`(${book.title.toLowerCase()}, ${book.author.toLowerCase()})`),
      sql`, `,
    );
    const found = await rows<{ title: string; author: string; bookId: number }>(
      this.db,
      sql`
        select distinct on (v.title, v.author) v.title, v.author, m.book_id as "bookId"
        from (values ${values}) as v(title, author)
        join book_metadata m on lower(m.title) = v.title
        join books b on b.id = m.book_id and b.status = 'present'
        where v.author = '' or exists (
          select 1 from book_authors ba join authors a on a.id = ba.author_id where ba.book_id = m.book_id and lower(a.name) = v.author
        )
        order by v.title, v.author, m.book_id
      `,
    );
    return new Map(found.map((row) => [`${row.title}|${row.author}`, row.bookId]));
  }

  async save(levels: readonly (MeasuredBook & { bookId: number })[], now: Date): Promise<void> {
    for (let start = 0; start < levels.length; start += 500) {
      const chunk = levels.slice(start, start + 500);
      await this.db
        .insert(discoverBookLevels)
        .values(
          chunk.map((level) => ({
            bookId: level.bookId,
            cefr: level.cefr,
            unknownPerPage: level.unknownPerPage,
            n95: level.n95,
            pagesEst: level.pagesEst,
            genres: level.genres,
            measuredAt: level.measuredAt,
            importedAt: now,
          })),
        )
        .onConflictDoUpdate({
          target: discoverBookLevels.bookId,
          set: {
            cefr: sql`excluded.cefr`,
            unknownPerPage: sql`excluded.unknown_per_page`,
            n95: sql`excluded.n95`,
            pagesEst: sql`excluded.pages_est`,
            genres: sql`excluded.genres`,
            measuredAt: sql`excluded.measured_at`,
            importedAt: now,
          },
          // A level the server measured wins: an import never replaces it.
          setWhere: eq(discoverBookLevels.source, 'import'),
        });
    }
  }

  /** A level the server measured, replacing any imported one; the genres an import gave the book are kept. */
  async saveMeasured(
    level: { bookId: number; cefr: CefrLevel; unknownPerPage: number; n95: number | null; pagesEst: number },
    now: Date,
  ): Promise<void> {
    await this.db
      .insert(discoverBookLevels)
      .values({ ...level, measuredAt: now, importedAt: now, source: 'measure' })
      .onConflictDoUpdate({
        target: discoverBookLevels.bookId,
        set: { cefr: level.cefr, unknownPerPage: level.unknownPerPage, n95: level.n95, pagesEst: level.pagesEst, measuredAt: now, source: 'measure' },
      });
  }

  /** Books at these levels, at most so many unknown words a page, easiest first (level, then unknown words). */
  /**
   * One level row for a reader, easiest first: measured books in these levels, in the libraries she can see
   * (all of them when `libraryIds` is null), with an unknown-words-a-page limit either way, tagged with one
   * of the genres when given, that she has not read; at most `limit`.
   */
  async levelRow(query: LevelRowQuery): Promise<StoredLevel[]> {
    if (query.levels.length === 0 || query.libraryIds?.length === 0 || query.genres?.length === 0) return [];
    const unknown =
      query.unknown === null
        ? sql``
        : 'atMost' in query.unknown
          ? sql`and (l.unknown_per_page is null or l.unknown_per_page <= ${query.unknown.atMost})`
          : sql`and l.unknown_per_page > ${query.unknown.over}`;
    return rows<StoredLevel>(
      this.db,
      sql`
        select l.book_id as "bookId", l.cefr, l.unknown_per_page as "unknownPerPage", l.pages_est as "pagesEst", l.genres
        from discover_book_levels l
        join books b on b.id = l.book_id
        where l.cefr in (${list(query.levels)})
          ${query.libraryIds === null ? sql`` : sql`and b.library_id in (${list(query.libraryIds)})`}
          ${unknown}
          ${query.genres === null ? sql`` : sql`and l.genres ?| array[${list(query.genres)}]::text[]`}
          and not exists (
            select 1 from user_book_status s where s.user_id = ${query.userId} and s.book_id = l.book_id and s.status = 'read'
          )
        order by array_position(array[${list(CEFR_LEVELS)}]::text[], l.cefr::text), l.unknown_per_page asc nulls last, l.book_id
        limit ${query.limit}
      `,
    );
  }

  /** Every library folder path, as stored. */
  async folderPaths(): Promise<string[]> {
    return (await rows<{ path: string }>(this.db, sql`select distinct path from library_folders`)).map((row) => row.path);
  }

  /** The libraries these books live in. */
  async libraryIdsOf(bookIds: readonly number[]): Promise<number[]> {
    if (bookIds.length === 0) return [];
    const found = await rows<{ libraryId: number }>(
      this.db,
      sql`select distinct library_id as "libraryId" from books where id in (${list(bookIds)})`,
    );
    return found.map((row) => row.libraryId);
  }

  /** The libraries a custom field is shown in. */
  async fieldLibraryIds(fieldId: number): Promise<number[]> {
    const found = await rows<{ libraryId: number }>(
      this.db,
      sql`select library_id as "libraryId" from custom_metadata_library_fields where field_id = ${fieldId}`,
    );
    return found.map((row) => row.libraryId);
  }

  async any(): Promise<boolean> {
    return (await rows<{ found: number }>(this.db, sql`select 1 as found from discover_book_levels limit 1`)).length > 0;
  }
}
