import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

import { bookPublicRatingRowsSql, bookPublicRatingSortSql, bookPublicRatingSql } from './book-public-rating';

const RANKING = 'ORDER BY coalesce(bcr.rating_count, 0) DESC, bcr.provider ASC';

function render(query: ReturnType<typeof sql>) {
  const { sql: text, params } = new PgDialect().sqlToQuery(query);
  return { text: text.replace(/\s+/g, ' ').trim(), params };
}

describe('bookPublicRatingSql', () => {
  it('picks the rating with the most votes for the given book, skipping zero scores', () => {
    const { text, params } = render(bookPublicRatingSql(sql.raw('books.id')));

    expect(text).toBe(`( SELECT bcr.rating FROM book_community_ratings bcr WHERE bcr.book_id = books.id AND bcr.rating > 0 ${RANKING} LIMIT 1 )`);
    expect(params).toEqual([]);
  });
});

describe('bookPublicRatingSortSql', () => {
  it('weights the most voted rating by its vote count toward a 3.8 prior of 50 votes', () => {
    const { text, params } = render(bookPublicRatingSortSql(sql.raw('r.id')));

    expect(text).toBe(
      '( SELECT (coalesce(bcr.rating_count, 0) * bcr.rating + 50 * 3.8) / (coalesce(bcr.rating_count, 0) + 50) ' +
        `FROM book_community_ratings bcr WHERE bcr.book_id = r.id AND bcr.rating > 0 ${RANKING} LIMIT 1 )`,
    );
    expect(params).toEqual([]);
  });
});

describe('bookPublicRatingRowsSql', () => {
  it('returns one row per book ranked the same way as the sort', () => {
    const { text, params } = render(bookPublicRatingRowsSql([3, 9]));

    expect(text).toBe(
      'SELECT DISTINCT ON (bcr.book_id) bcr.book_id, bcr.provider, bcr.rating, bcr.rating_count FROM book_community_ratings bcr ' +
        `WHERE bcr.book_id IN ($1, $2) AND bcr.rating > 0 ORDER BY bcr.book_id, ${RANKING.slice('ORDER BY '.length)}`,
    );
    expect(params).toEqual([3, 9]);
  });
});
