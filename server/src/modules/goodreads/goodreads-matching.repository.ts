import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

/** A Goodreads book to find in the library. */
export interface MatchWanted {
  goodreadsId: string;
  title: string;
  authors: string[];
}

/** The last word of a name, accents and case folded: "Ursula K. Le Guin" is "guin". */
export function surname(author: string): string | null {
  const folded = author
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return folded.split(' ').pop() || null;
}

/** Accents, case, "&" and punctuation folded as the sync script's matchers.norm did. Both sides fold here, so they always agree. */
const fold = (value: SQL) => sql`trim(regexp_replace(replace(lower(public.bookorbit_unaccent(${value})), '&', ' and '), '[^a-z0-9]+', ' ', 'g'))`;
/** A title without its bracketed groups (series, Unabridged) and without a subtitle after a colon, as matchers.title_keys. */
const bare = (value: SQL) => sql`split_part(regexp_replace(${value}, '\\s*[(\\[][^)\\]]*[)\\]]', ' ', 'g'), ':', 1)`;
const list = (values: readonly (string | number)[]) =>
  sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );

/**
 * Library copies of Goodreads books, as the sync script found them: by the Goodreads id stored on the
 * copy, and by a title key and an author surname in common. Only present copies in the libraries the
 * user may see (null: every library).
 */
@Injectable()
export class GoodreadsMatchingRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async match(wanted: readonly MatchWanted[], libraryIds: readonly number[] | null): Promise<Map<string, number[]>> {
    const found = new Map<string, Set<number>>();
    if (wanted.length === 0 || libraryIds?.length === 0) return new Map();
    const scope = libraryIds === null ? sql`true` : sql`b.library_id in (${list(libraryIds)})`;
    const add = (goodreadsId: string, bookId: number) => found.set(goodreadsId, (found.get(goodreadsId) ?? new Set()).add(bookId));

    const byId = await this.rows<{ goodreads_id: string; book_id: number }>(sql`
      select m.goodreads_id, b.id as book_id
      from book_metadata m join books b on b.id = m.book_id
      where b.status = 'present' and ${scope} and m.goodreads_id in (${list(wanted.map((book) => book.goodreadsId))})
    `);
    for (const row of byId) add(row.goodreads_id, row.book_id);

    const rows = sql.join(
      wanted.map((book) => sql`(${book.goodreadsId}::text, ${book.title}::text)`),
      sql`, `,
    );
    const byTitle = await this.rows<{ goodreads_id: string; book_id: number; authors: string[] }>(sql`
      with wanted(goodreads_id, title) as (values ${rows}),
      keys as (
        select goodreads_id, ${fold(sql`title`)} as key from wanted
        union
        select goodreads_id, ${fold(bare(sql`title`))} from wanted
      ),
      library as (
        select b.id, ${fold(sql`m.title`)} as full_key, ${fold(bare(sql`m.title`))} as bare_key
        from book_metadata m join books b on b.id = m.book_id
        where b.status = 'present' and ${scope} and m.title is not null
      ),
      hits as (
        select k.goodreads_id, l.id as book_id from keys k join library l on l.full_key = k.key where k.key <> ''
        union
        select k.goodreads_id, l.id from keys k join library l on l.bare_key = k.key where k.key <> ''
      )
      select h.goodreads_id, h.book_id,
        coalesce((select array_agg(a.name) from book_authors ba join authors a on a.id = ba.author_id where ba.book_id = h.book_id), '{}') as authors
      from hits h
    `);
    const surnamesOf = new Map(
      wanted.map((book) => [book.goodreadsId, new Set(book.authors.map(surname).filter((name): name is string => name !== null))]),
    );
    for (const row of byTitle) {
      const wantedSurnames = surnamesOf.get(row.goodreads_id);
      if (wantedSurnames && wantedSurnames.size > 0 && !row.authors.some((name) => wantedSurnames.has(surname(name) ?? ''))) continue;
      add(row.goodreads_id, row.book_id);
    }
    return new Map([...found].map(([goodreadsId, books]) => [goodreadsId, [...books].sort((a, b) => a - b)]));
  }

  private async rows<T>(query: SQL): Promise<T[]> {
    const result = await this.db.execute(query);
    return (result as unknown as { rows: T[] }).rows;
  }
}
