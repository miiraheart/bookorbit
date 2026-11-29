import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

import { linkMembersCte } from './link-collapse-sql';

describe('linkMembersCte', () => {
  it('picks a present edition, then the one read last, then an audiobook, then the lead, then the lowest id', () => {
    const { sql: text, params } = new PgDialect().sqlToQuery(linkMembersCte(sql`true`, 7));
    const order = text.replace(/\s+/g, ' ');

    const keys = [
      `CASE WHEN books.status = 'present' THEN 0 ELSE 1 END`,
      'book_last_read.last_read_at DESC NULLS LAST',
      'CASE WHEN (SELECT lower(pf.format) FROM book_files pf WHERE pf.id = books.primary_file_id) IN (',
      'CASE WHEN books.id = g.lead_book_id THEN 0 ELSE 1 END',
      'books.id ) AS pref_rn',
    ];
    const positions = keys.map((key) => order.indexOf(key));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(params).toEqual(expect.arrayContaining(['m4b', 'mp3', 'm4a', 'opus', 'ogg', 'flac']));
  });
});
