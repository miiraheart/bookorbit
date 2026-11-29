import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';

/**
 * A book's public rating is its community rating backed by the most votes. Rows without a vote count
 * rank after every counted one, and a zero score (a provider with no ratings) never counts.
 */
const PUBLIC_RATING_WHERE = 'bcr.rating > 0';
const PUBLIC_RATING_ORDER = 'coalesce(bcr.rating_count, 0) DESC, bcr.provider ASC';

export type BookPublicRatingRow = { book_id: number; provider: string; rating: number; rating_count: number | null };

export function bookPublicRatingSql(bookId: SQLWrapper): SQL<number | null> {
  return sql<number | null>`(
    SELECT bcr.rating FROM book_community_ratings bcr
    WHERE bcr.book_id = ${bookId} AND ${sql.raw(PUBLIC_RATING_WHERE)}
    ORDER BY ${sql.raw(PUBLIC_RATING_ORDER)} LIMIT 1
  )`;
}

export function bookPublicRatingRowsSql(bookIds: number[]): SQL {
  return sql`
    SELECT DISTINCT ON (bcr.book_id) bcr.book_id, bcr.provider, bcr.rating, bcr.rating_count
    FROM book_community_ratings bcr
    WHERE bcr.book_id IN (${sql.join(
      bookIds.map((id) => sql`${id}`),
      sql`, `,
    )}) AND ${sql.raw(PUBLIC_RATING_WHERE)}
    ORDER BY bcr.book_id, ${sql.raw(PUBLIC_RATING_ORDER)}
  `;
}
