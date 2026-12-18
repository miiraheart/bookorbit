import { PgDialect } from 'drizzle-orm/pg-core';

import * as schema from '../../db/schema';
import { ReaderPreferencesRepository } from './reader-preferences.repository';
import type { StoredInOrder, WrittenInOrder } from './reader-settings-ordering';

const dialect = new PgDialect();

function render(fragment: unknown) {
  return dialect.sqlToQuery(fragment as never);
}

type Step =
  | { op: 'insert'; table: unknown; values: unknown; conflict: { target: unknown; set: Record<string, unknown> }; returning: unknown }
  | { op: 'lock'; query: unknown }
  | { op: 'read'; where: unknown }
  | { op: 'delete'; table: unknown; where: unknown }
  | { op: 'update'; table: unknown; set: unknown; where: unknown };

interface StoredRow {
  settings: Record<string, unknown>;
  updatedAt: Date;
}

/**
 * A transaction that records every statement in the order it was built, so the tests can show the
 * clock row is locked before anything is read and updated after everything else.
 */
function makeDb(clockRow: { resetAt: number | null; keyTimes: Record<string, number> }, settingsRow: StoredRow | undefined) {
  const steps: Step[] = [];

  const tx = {
    execute: vi.fn((query: unknown) => {
      steps.push({ op: 'lock', query });
      return Promise.resolve();
    }),
    insert: vi.fn((table: unknown) => ({
      values: (values: unknown) => ({
        onConflictDoUpdate: (conflict: { target: unknown; set: Record<string, unknown> }) => {
          const step: Step = { op: 'insert', table, values, conflict, returning: undefined };
          steps.push(step);
          return {
            returning: (fields: unknown) => {
              step.returning = fields;
              return Promise.resolve([clockRow]);
            },
            then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(undefined).then(resolve, reject),
          };
        },
      }),
    })),
    query: {
      readerPreferences: {
        findFirst: vi.fn((config: { where: unknown }) => {
          steps.push({ op: 'read', where: config.where });
          return Promise.resolve(settingsRow);
        }),
      },
      readerDefaultPreferences: {
        findFirst: vi.fn((config: { where: unknown }) => {
          steps.push({ op: 'read', where: config.where });
          return Promise.resolve(settingsRow);
        }),
      },
    },
    delete: vi.fn((table: unknown) => ({
      where: (where: unknown) => {
        steps.push({ op: 'delete', table, where });
        return Promise.resolve();
      },
    })),
    update: vi.fn((table: unknown) => ({
      set: (set: unknown) => ({
        where: (where: unknown) => {
          steps.push({ op: 'update', table, set, where });
          return Promise.resolve();
        },
      }),
    })),
  };

  const db = { transaction: vi.fn(async (run: (t: typeof tx) => Promise<unknown>) => run(tx)) };
  return { db, tx, steps };
}

const CLOCK = { resetAt: 1_700_000_000_000, keyTimes: { isDark: 1_700_000_000_500 } };
const NEXT_CLOCK = { resetAt: 1_700_000_000_000, keyTimes: { isDark: 1_700_000_000_500, fontSize: 1_700_000_001_000 } };
const ROW_CHANGED = new Date(1_700_000_000_700);

const cases = [
  {
    name: 'savePreferenceInOrder',
    save: (repo: ReaderPreferencesRepository, decide: (stored: StoredInOrder) => WrittenInOrder) => repo.savePreferenceInOrder(4, 88, decide),
    clockTable: schema.readerPreferenceClocks,
    settingsTable: schema.readerPreferences,
    clockIds: { userId: 4, bookFileId: 88 },
    clockTarget: [schema.readerPreferenceClocks.userId, schema.readerPreferenceClocks.bookFileId],
    settingsTarget: [schema.readerPreferences.userId, schema.readerPreferences.bookFileId],
    idParams: [4, 88],
    tableName: 'reader_preferences',
    clockTableName: 'reader_preference_clocks',
  },
  {
    name: 'saveDefaultInOrder',
    save: (repo: ReaderPreferencesRepository, decide: (stored: StoredInOrder) => WrittenInOrder) => repo.saveDefaultInOrder(4, 'epub', decide),
    clockTable: schema.readerDefaultClocks,
    settingsTable: schema.readerDefaultPreferences,
    clockIds: { userId: 4, formatGroup: 'epub' },
    clockTarget: [schema.readerDefaultClocks.userId, schema.readerDefaultClocks.formatGroup],
    settingsTarget: [schema.readerDefaultPreferences.userId, schema.readerDefaultPreferences.formatGroup],
    idParams: [4, 'epub'],
    tableName: 'reader_default_preferences',
    clockTableName: 'reader_default_clocks',
  },
];

/** The statements after a book save's book file lock, whose place its own test pins. */
const afterLock = (steps: Step[]) => steps.filter((step) => step.op !== 'lock');
const opsAfterLock = (steps: Step[]) => afterLock(steps).map((step) => step.op);

describe('ReaderPreferencesRepository.savePreferenceInOrder lock order', () => {
  it('locks the book file before the clock row, in the order a duplicate file merge takes them, so the two cannot deadlock', async () => {
    const { db, steps } = makeDb(CLOCK, undefined);
    const repo = new ReaderPreferencesRepository(db as never);

    await repo.savePreferenceInOrder(4, 88, () => ({ settings: { fontSize: 20 }, clock: CLOCK }));

    const first = steps[0];
    if (first?.op !== 'lock') throw new Error('expected the book file lock first');
    const query = render(first.query);
    expect(query.sql).toBe('select 1 from "book_files" where "book_files"."id" = $1 for key share');
    expect(query.params).toEqual([88]);
    expect(steps[1]?.op).toBe('insert');
  });
});

describe.each(cases)('ReaderPreferencesRepository.$name', (c) => {
  it('creates and locks the clock row first, with a no-op conflict update so the row is returned and locked', async () => {
    const { db, steps } = makeDb(CLOCK, undefined);
    const repo = new ReaderPreferencesRepository(db as never);

    await c.save(repo, () => ({ settings: null, clock: CLOCK }));

    expect(db.transaction).toHaveBeenCalledTimes(1);
    // Only the book file lock of a book's save may come before it.
    const first = steps.find((step) => step.op !== 'lock');
    if (first?.op !== 'insert') throw new Error('expected the clock insert before any read or write');
    expect(first.table).toBe(c.clockTable);
    expect(first.values).toEqual(c.clockIds);
    expect(first.conflict.target).toEqual(c.clockTarget);
    expect(Object.keys(first.conflict.set)).toEqual(['userId']);
    expect(render(first.conflict.set.userId).sql).toBe('excluded.user_id');
    expect(first.returning).toEqual({ resetAt: c.clockTable.resetAt, keyTimes: c.clockTable.keyTimes });
  });

  it('reads the settings row after the lock and hands decide what was read', async () => {
    const { db, steps } = makeDb(CLOCK, { settings: { isDark: true }, updatedAt: ROW_CHANGED });
    const repo = new ReaderPreferencesRepository(db as never);
    const decide = vi.fn((stored: StoredInOrder): WrittenInOrder => ({ settings: stored.settings, clock: stored.clock }));

    await c.save(repo, decide);

    expect(opsAfterLock(steps).slice(0, 2)).toEqual(['insert', 'read']);
    const read = afterLock(steps)[1];
    if (read?.op !== 'read') throw new Error('expected a read');
    const where = render(read.where);
    expect(where.sql).toContain(`"${c.tableName}"."user_id" = $1`);
    expect(where.params).toEqual(c.idParams);
    expect(decide).toHaveBeenCalledTimes(1);
    expect(decide).toHaveBeenCalledWith({ settings: { isDark: true }, rowChangedAt: ROW_CHANGED.getTime(), clock: CLOCK });
  });

  it('hands decide no settings and no row time when there is no settings row', async () => {
    const { db } = makeDb(CLOCK, undefined);
    const repo = new ReaderPreferencesRepository(db as never);
    const decide = vi.fn((): WrittenInOrder => ({ settings: null, clock: CLOCK }));

    await c.save(repo, decide);

    expect(decide).toHaveBeenCalledWith({ settings: null, rowChangedAt: null, clock: CLOCK });
  });

  it('deletes the settings row when nothing is kept, then writes the clock', async () => {
    const { db, steps } = makeDb(CLOCK, { settings: { isDark: true }, updatedAt: ROW_CHANGED });
    const repo = new ReaderPreferencesRepository(db as never);
    const next: WrittenInOrder = { settings: null, clock: NEXT_CLOCK };

    const result = await c.save(repo, () => next);

    expect(opsAfterLock(steps)).toEqual(['insert', 'read', 'delete', 'update']);
    const del = afterLock(steps)[2];
    if (del?.op !== 'delete') throw new Error('expected a delete');
    expect(del.table).toBe(c.settingsTable);
    expect(render(del.where).params).toEqual(c.idParams);
    expect(result).toBe(next);
  });

  it('upserts the kept settings, then writes the clock', async () => {
    const { db, steps } = makeDb(CLOCK, undefined);
    const repo = new ReaderPreferencesRepository(db as never);
    const next: WrittenInOrder = { settings: { isDark: true, fontSize: 20 }, clock: NEXT_CLOCK };

    const result = await c.save(repo, () => next);

    expect(opsAfterLock(steps)).toEqual(['insert', 'read', 'insert', 'update']);
    const upsert = afterLock(steps)[2];
    if (upsert?.op !== 'insert') throw new Error('expected an insert');
    expect(upsert.table).toBe(c.settingsTable);
    expect(upsert.values).toEqual({ ...c.clockIds, settings: { isDark: true, fontSize: 20 }, updatedAt: expect.any(Date) });
    expect(upsert.conflict.target).toEqual(c.settingsTarget);
    expect(upsert.conflict.set).toEqual({ settings: { isDark: true, fontSize: 20 }, updatedAt: expect.any(Date) });
    expect(result).toBe(next);
  });

  it('writes the clock decide returned last, on the clock row of the same ids', async () => {
    const { db, steps } = makeDb(CLOCK, undefined);
    const repo = new ReaderPreferencesRepository(db as never);

    await c.save(repo, () => ({ settings: { isDark: true }, clock: NEXT_CLOCK }));

    const last = steps.at(-1);
    if (last?.op !== 'update') throw new Error('expected the clock update last');
    expect(last.table).toBe(c.clockTable);
    expect(last.set).toEqual({ resetAt: NEXT_CLOCK.resetAt, keyTimes: NEXT_CLOCK.keyTimes });
    const where = render(last.where);
    expect(where.sql).toContain(`"${c.clockTableName}"."user_id" = $1`);
    expect(where.params).toEqual(c.idParams);
  });
});
