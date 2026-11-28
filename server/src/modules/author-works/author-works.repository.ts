import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { AUTHOR_WORKS_PROVIDER_KEY, type GoodreadsRequests } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { groupRequests } from '../goodreads/goodreads-requests';
import type { LocalAuthorBook } from './author-works-match';

type Db = NodePgDatabase<typeof schema>;

export type AuthorName = {
  id: number;
  name: string;
};

type BookRow = {
  id: number;
  title: string | null;
  subtitle: string | null;
  isbn13: string | null;
  language: string | null;
  hardcover_id: string | null;
};

function idList(ids: readonly number[]) {
  return sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );
}

@Injectable()
export class AuthorWorksRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Every author row, so the spellings of one person ("Card, Orson Scott", "Orson Scott Card") can be grouped. */
  async authorNames(): Promise<AuthorName[]> {
    const result = await this.db.execute<AuthorName>(sql`select id, name from authors`);
    return result.rows;
  }

  async firstAuthorOfBook(bookId: number, libraryIds: readonly number[]): Promise<AuthorName | null> {
    if (libraryIds.length === 0) return null;
    const result = await this.db.execute<AuthorName>(sql`
      select a.id, a.name
      from books b
      join book_authors ba on ba.book_id = b.id
      join authors a on a.id = ba.author_id
      where b.id = ${bookId} and b.library_id in (${idList(libraryIds)})
      order by ba.display_order
      limit 1
    `);
    return result.rows[0] ?? null;
  }

  /** The present books by any of these author rows, inside the libraries this user can see. */
  async booksByAuthors(authorIds: readonly number[], libraryIds: readonly number[]): Promise<LocalAuthorBook[]> {
    if (authorIds.length === 0 || libraryIds.length === 0) return [];
    const result = await this.db.execute<BookRow>(sql`
      select distinct b.id, bm.title, bm.subtitle, bm.isbn13, bm.language, bm.hardcover_id
      from books b
      join book_metadata bm on bm.book_id = b.id
      join book_authors ba on ba.book_id = b.id
      where ba.author_id in (${idList(authorIds)})
        and b.library_id in (${idList(libraryIds)})
        and b.status = 'present'
        and bm.title is not null
    `);
    return result.rows.map((row) => ({
      id: row.id,
      title: row.title ?? '',
      subtitle: row.subtitle,
      isbn13: row.isbn13,
      language: row.language,
      hardcoverSlug: row.hardcover_id,
    }));
  }

  /** The newest request per Hardcover book and media kind this user filed from a by-author row. */
  async findRequests(userId: number, slugs: readonly string[]): Promise<Map<string, GoodreadsRequests>> {
    if (slugs.length === 0) return new Map();
    const rows = await this.db
      .select({
        id: schema.bookRequests.id,
        status: schema.bookRequests.status,
        providerId: schema.bookRequests.providerId,
        mediaKind: schema.bookRequests.mediaKind,
        selfServe: schema.bookRequests.selfServe,
      })
      .from(schema.bookRequests)
      .where(
        and(
          eq(schema.bookRequests.userId, userId),
          eq(schema.bookRequests.providerKey, AUTHOR_WORKS_PROVIDER_KEY),
          inArray(schema.bookRequests.providerId, [...slugs]),
        ),
      )
      .orderBy(desc(schema.bookRequests.id));
    return groupRequests(rows);
  }
}
