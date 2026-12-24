import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

import { BookCompletionRepository } from './book-completion.repository';

const dialect = new PgDialect();

/** Captures the where clause each query is built with, rendered the way Postgres receives it. */
function capturingDb() {
  const wheres: string[] = [];
  const where = (condition: SQL) => {
    wheres.push(dialect.sqlToQuery(condition).sql);
    const rows = { then: (resolve: (rows: unknown[]) => unknown) => resolve([]) };
    return { returning: () => Promise.resolve([]), orderBy: () => rows, ...rows };
  };
  const db = {
    update: () => ({ set: () => ({ where }) }),
    select: () => ({ from: () => ({ where }) }),
  };
  return { db, wheres };
}

describe('BookCompletionRepository and the read-along job of a completion', () => {
  it('compares the uuid job id as text, so a stored value of another shape never throws', async () => {
    const { db, wheres } = capturingDb();
    const repository = new BookCompletionRepository(db as never);

    await repository.expireStale('EXPIRED');
    await repository.findOpen();

    expect(wheres).toHaveLength(2);
    for (const where of wheres) {
      expect(where).toContain('j.id::text = "book_completions"."read_along_job_id"');
      expect(where).not.toMatch(/j\.id = "book_completions"/);
    }
  });

  it('follows a month-old completion by one rule in both queries: not finished, job active or done well', async () => {
    const { db, wheres } = capturingDb();
    const repository = new BookCompletionRepository(db as never);

    await repository.expireStale('EXPIRED');
    await repository.findOpen();

    const [expire, open] = wheres as [string, string];
    const jobClause = (where: string) => where.replace(/\$\d+/g, '$').match(/exists \(select 1 from "read_aloud_jobs" j [^)]*\)\)/)?.[0];
    expect(jobClause(expire)).toBeDefined();
    expect(jobClause(open)).toBe(jobClause(expire));
    expect(open).toMatch(/"book_completions"\."state" not in/);
    expect(open).not.toMatch(/"book_completions"\."state" in \(\$\d+, \$\d+\)/);
  });
});
