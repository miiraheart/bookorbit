import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

import { BookCompletionRepository } from './book-completion.repository';

const dialect = new PgDialect();

/** Captures the where clause each query is built with, rendered the way Postgres receives it. */
function capturingDb() {
  const wheres: string[] = [];
  const where = (condition: SQL) => {
    wheres.push(dialect.sqlToQuery(condition).sql);
    return { returning: () => Promise.resolve([]), then: (resolve: (rows: unknown[]) => unknown) => resolve([]) };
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

describe('BookCompletionRepository and an ended "complete"', () => {
  it('lists every ended one after the open ones, a cancelled one included', async () => {
    const orders: string[] = [];
    const chain = {
      from: () => chain,
      where: () => chain,
      orderBy: (...parts: SQL[]) => {
        orders.push(...parts.map((part) => dialect.sqlToQuery(part).params.join(',')));
        return chain;
      },
      limit: () => Promise.resolve([]),
    };
    await new BookCompletionRepository({ select: () => chain } as never).findRecent(7, 5);
    expect(orders[0]!.split(',').sort()).toEqual(['attention', 'cancelled', 'failed', 'ready']);
  });

  it('clears the reason of a "complete" a person cancelled: a cancel is not a refusal', async () => {
    const sets: Record<string, unknown>[] = [];
    const db = {
      update: () => ({
        set: (values: Record<string, unknown>) => {
          sets.push(values);
          return { where: () => ({ returning: () => Promise.resolve([]) }) };
        },
      }),
    };
    await new BookCompletionRepository(db as never).cancel(3);
    expect(sets[0]).toMatchObject({ state: 'cancelled', reason: null });
  });
});
