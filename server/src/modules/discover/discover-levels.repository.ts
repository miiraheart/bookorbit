import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { CEFR_LEVELS, type CefrLevel } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { discoverBookLevels } from '../../db/schema';
import type { MeasuredBook } from './discover-levels';

type Db = NodePgDatabase<typeof schema>;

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
        });
    }
  }

  /** Books at these levels, at most so many unknown words a page, easiest first (level, then unknown words). */
  async atLevels(levels: readonly CefrLevel[], maxUnknownPerPage: number | null): Promise<StoredLevel[]> {
    if (levels.length === 0) return [];
    return rows<StoredLevel>(
      this.db,
      sql`
        select book_id as "bookId", cefr, unknown_per_page as "unknownPerPage", pages_est as "pagesEst", genres
        from discover_book_levels
        where cefr in (${list(levels)}) ${maxUnknownPerPage === null ? sql`` : sql`and (unknown_per_page is null or unknown_per_page <= ${maxUnknownPerPage})`}
        order by array_position(array[${list(CEFR_LEVELS)}]::text[], cefr::text), unknown_per_page asc nulls last, book_id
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
