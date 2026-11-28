import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export const COMMUNITY_RATING_BACKFILL_SETTING_KEY = 'community_rating_backfill_v1';

export interface BackfillBookRow {
  id: number;
  title: string;
  authors: string[];
  isbn13: string | null;
  isbn10: string | null;
  hardcoverId: string | null;
  goodreadsId: string | null;
  hasHardcover: boolean;
  hasGoodreads: boolean;
}

type RawRow = {
  id: number;
  title: string | null;
  authors: string[] | null;
  isbn13: string | null;
  isbn10: string | null;
  hardcover_id: string | null;
  goodreads_id: string | null;
  has_hardcover: boolean;
  has_goodreads: boolean;
};

@Injectable()
export class CommunityRatingBackfillRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Books still missing a rating this job can fetch, skipping any whose rating field is locked. */
  async pending(afterId: number, limit: number, bookIds?: readonly number[]): Promise<BackfillBookRow[]> {
    const scope = bookIds?.length
      ? sql`b.id in (${sql.join(
          bookIds.map((id) => sql`${id}`),
          sql`, `,
        )})`
      : sql`b.id > ${afterId}`;
    const result = await this.db.execute<RawRow>(sql`
      select b.id, bm.title, bm.isbn13, bm.isbn10, bm.hardcover_id, bm.goodreads_id,
        (select array_agg(a.name order by ba.display_order)
           from book_authors ba join authors a on a.id = ba.author_id where ba.book_id = b.id) as authors,
        exists(select 1 from book_community_ratings r where r.book_id = b.id and r.provider = 'hardcover') as has_hardcover,
        exists(select 1 from book_community_ratings r where r.book_id = b.id and r.provider = 'goodreads') as has_goodreads
      from books b
      join book_metadata bm on bm.book_id = b.id
      where ${scope}
        and b.status = 'present'
        and bm.title is not null
        and not ('communityRating' = any(bm.locked_fields))
        and (
          not exists(select 1 from book_community_ratings r where r.book_id = b.id and r.provider = 'hardcover')
          or (bm.goodreads_id is not null
              and not exists(select 1 from book_community_ratings r where r.book_id = b.id and r.provider = 'goodreads'))
        )
      order by b.id
      limit ${limit}
    `);
    return result.rows.map((row) => ({
      id: row.id,
      title: row.title ?? '',
      authors: row.authors ?? [],
      isbn13: row.isbn13,
      isbn10: row.isbn10,
      hardcoverId: row.hardcover_id,
      goodreadsId: row.goodreads_id,
      hasHardcover: row.has_hardcover,
      hasGoodreads: row.has_goodreads,
    }));
  }

  /** One provider's row only: the other providers' ratings on the book are left as they are. */
  async upsert(bookId: number, provider: string, rating: number, ratingCount: number): Promise<void> {
    await this.db
      .insert(schema.bookCommunityRatings)
      .values({ bookId, provider, rating, ratingCount })
      .onConflictDoUpdate({
        target: [schema.bookCommunityRatings.bookId, schema.bookCommunityRatings.provider],
        set: { rating, ratingCount, updatedAt: new Date() },
      });
  }

  async readCursor(): Promise<number> {
    const row = await this.db.query.appSettings.findFirst({ where: eq(schema.appSettings.key, COMMUNITY_RATING_BACKFILL_SETTING_KEY) });
    const parsed = Number(row?.value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
  }

  async writeCursor(bookId: number): Promise<void> {
    const value = String(bookId);
    await this.db
      .insert(schema.appSettings)
      .values({ key: COMMUNITY_RATING_BACKFILL_SETTING_KEY, value })
      .onConflictDoUpdate({ target: schema.appSettings.key, set: { value } });
  }
}
