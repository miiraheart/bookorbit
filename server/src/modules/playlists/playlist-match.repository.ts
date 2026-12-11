import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export type MatchCandidate = { bookId: number; title: string | null; authors: string[] };

/** Finds library books for imported rows: by ISBN first, then by title. Visibility is checked by the caller. */
@Injectable()
export class PlaylistMatchRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async byIsbn(isbns: string[]): Promise<Map<string, number>> {
    const found = new Map<string, number>();
    if (isbns.length === 0) return found;
    const list = sql.join(
      isbns.map((isbn) => sql`${isbn}`),
      sql`, `,
    );
    const result = await this.db.execute<{ isbn: string; book_id: number }>(sql`
      select distinct on (isbn) isbn, book_id from (
        select bm.isbn13 as isbn, bm.book_id from book_metadata bm join books b on b.id = bm.book_id
        where b.status = 'present' and bm.isbn13 in (${list})
        union all
        select bm.isbn10 as isbn, bm.book_id from book_metadata bm join books b on b.id = bm.book_id
        where b.status = 'present' and bm.isbn10 in (${list})
      ) found order by isbn, book_id
    `);
    for (const row of result.rows) found.set(row.isbn, Number(row.book_id));
    return found;
  }

  async describe(bookIds: number[]): Promise<Map<number, MatchCandidate>> {
    const found = new Map<number, MatchCandidate>();
    if (bookIds.length === 0) return found;
    const list = sql.join(
      bookIds.map((id) => sql`${id}`),
      sql`, `,
    );
    const result = await this.db.execute<{ book_id: number; title: string | null; authors: string[] | null }>(sql`
      select b.id as book_id, bm.title, array_remove(array_agg(a.name order by ba.display_order), null) as authors
      from books b
      left join book_metadata bm on bm.book_id = b.id
      left join book_authors ba on ba.book_id = b.id
      left join authors a on a.id = ba.author_id
      where b.id in (${list})
      group by b.id, bm.title
    `);
    for (const row of result.rows) found.set(Number(row.book_id), { bookId: Number(row.book_id), title: row.title, authors: row.authors ?? [] });
    return found;
  }

  /** Books whose title shares the row's first words, with their authors, best first. */
  async byTitle(title: string, limit = 6): Promise<MatchCandidate[]> {
    const words = title
      .replace(/#\s*[\d.]+$/, '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 4)
      .join(' ');
    if (!words) return [];
    const result = await this.db.execute<{ book_id: number; title: string | null; authors: string[] | null }>(sql`
      select b.id as book_id, bm.title,
        array_remove(array_agg(a.name order by ba.display_order), null) as authors
      from books b
      join book_metadata bm on bm.book_id = b.id
      left join book_authors ba on ba.book_id = b.id
      left join authors a on a.id = ba.author_id
      where b.status = 'present' and bm.title ilike ${`%${words.replace(/[%_\\]/g, '\\$&')}%`}
      group by b.id, bm.title
      order by similarity(lower(bm.title), lower(${title})) desc, b.id
      limit ${limit}
    `);
    return result.rows.map((row) => ({ bookId: Number(row.book_id), title: row.title, authors: row.authors ?? [] }));
  }
}
