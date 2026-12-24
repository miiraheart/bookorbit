/**
 * The read-along pair tables against a real Postgres, through the index job as the server runs it.
 * While no import has completed, the pairs are served from the old settings row, read only. A failed
 * import waits for a person. A completed one holds every row the old store served, in order, and the
 * old row is left as it was. Later writes go by audiobook, under the lock, and are never lost.
 * The cases run in order on one database: the first one has to find no completed import.
 */
import { randomUUID } from 'crypto';

import { ServiceUnavailableException } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import {
  dismissReadAlongCandidate,
  parseReadAlongPairsStore,
  READ_ALOUD_PAIRS_SETTING_KEY,
  setReadAlongPair,
  suggestReadAlongCandidate,
} from '../src/modules/read-aloud-pairs/read-aloud-pairs-store';
import { isPairsMoving, ReadAlongPairsStorage } from '../src/modules/read-aloud-pairs/read-along-pairs.storage';
import { readAlongIndexJob } from './helpers/read-along-import';

type Db = NodePgDatabase<typeof schema>;

describe('Read-along pair tables (e2e)', { timeout: 120_000 }, () => {
  let pool: Pool;
  let db: Db;
  let previousRow: string | null = null;
  const run = randomUUID().slice(0, 8);
  const ids = { audio: 0, ebook: 0, other: 0, third: 0, fourth: 0, suggested: 0 };
  const touched: number[] = [];

  async function setLegacyRow(value: string): Promise<void> {
    await db
      .insert(schema.appSettings)
      .values({ key: READ_ALOUD_PAIRS_SETTING_KEY, value })
      .onConflictDoUpdate({ target: schema.appSettings.key, set: { value } });
  }

  async function legacyRow(): Promise<string | null> {
    const [row] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, READ_ALOUD_PAIRS_SETTING_KEY));
    return row?.value ?? null;
  }

  function blob(pairs: Record<string, unknown>, dismissed: Record<string, number[]>, suggested: Record<string, number[]>): string {
    return JSON.stringify({ version: 1, pairs, dismissed, suggested });
  }

  function entry(ebookBookId: number, ebookFileId: number, extra: Record<string, unknown> = {}) {
    return { ebookBookId, ebookFileId, fileHash: `hash-${run}`, pairedAt: '2026-12-01T10:00:00.000Z', pairedBy: null, language: 'fr', ...extra };
  }

  beforeAll(async () => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    previousRow = await legacyRow();
    // Other suites on this database may have run an import already; this one starts from a server that never did.
    await db.delete(schema.readAlongIndexRuns);
    const base = 900_000_000 + Math.floor(Math.random() * 1_000_000) * 10;
    Object.assign(ids, { audio: base, ebook: base + 1, other: base + 2, third: base + 3, fourth: base + 4, suggested: base + 5 });
    touched.push(ids.audio, ids.suggested, ids.other);
  });

  afterAll(async () => {
    await db.delete(schema.readAlongPairs).where(inArray(schema.readAlongPairs.audiobookBookId, touched));
    await db.delete(schema.readAlongDismissals).where(inArray(schema.readAlongDismissals.audiobookBookId, touched));
    await db.delete(schema.readAlongSuggestions).where(inArray(schema.readAlongSuggestions.audiobookBookId, touched));
    if (previousRow === null) await db.delete(schema.appSettings).where(eq(schema.appSettings.key, READ_ALOUD_PAIRS_SETTING_KEY));
    else await setLegacyRow(previousRow);
    await pool.end();
  });

  it('keeps serving the old row read only after a failed import, keeps a suggestion, and waits for a person', async () => {
    const { service, runs, storage } = readAlongIndexJob(db);
    expect(await storage.isImported()).toBe(false);
    // An audiobook id past the integer range: the store serves it, the table cannot hold it, so the import fails.
    await setLegacyRow(blob({ [ids.audio]: entry(ids.ebook, 11), 3000000000: entry(ids.ebook, 12) }, {}, {}));

    await service.onApplicationBootstrap();
    await service.kick();

    const failure = await runs.latestImportFailure();
    expect(failure).toMatchObject({ status: 'failed', errorCode: 'import-write' });
    expect(await runs.needsYou(failure!.id)).toBe(true);
    const needsYou = await runs.pageForJobs({ view: 'needs-you', cutoffAt: new Date(0), after: null, typeIndex: 0, limit: 10 });
    expect(needsYou.map((row) => [row.id, row.needsYou])).toEqual([[failure!.id, true]]);
    expect(await runs.countForJobs(new Date(0))).toMatchObject({ needsYou: 1, failed: 0 });
    expect(await db.select().from(schema.readAlongPairs).where(eq(schema.readAlongPairs.audiobookBookId, ids.audio))).toEqual([]);

    const read = await storage.read([ids.audio]);
    expect(read.pairs[String(ids.audio)]).toMatchObject({ ebookBookId: ids.ebook, ebookFileId: 11 });
    expect(Object.keys(read.pairs)).toEqual([String(ids.audio)]);

    const refused = await storage
      .update((store) => dismissReadAlongCandidate(store, ids.audio, ids.other), null, [ids.audio])
      .catch((error) => error);
    expect(refused).toBeInstanceOf(ServiceUnavailableException);
    expect(isPairsMoving(refused)).toBe(true);
    expect(await db.select().from(schema.readAlongDismissals).where(eq(schema.readAlongDismissals.audiobookBookId, ids.audio))).toEqual([]);

    await storage.update((store) => void suggestReadAlongCandidate(store, ids.suggested, ids.fourth), null, [ids.suggested]);
    expect(await db.select().from(schema.readAlongSuggestions).where(eq(schema.readAlongSuggestions.audiobookBookId, ids.suggested))).toHaveLength(1);

    // A write error may be the database for a moment, so the next boot tries again, and the new failure is the one that waits.
    await service.onApplicationBootstrap();
    await service.kick();
    const again = await runs.latestImportFailure();
    expect(again).toMatchObject({ status: 'failed', errorCode: 'import-write' });
    expect(again!.id).toBeGreaterThan(failure!.id);
    expect([await runs.needsYou(failure!.id), await runs.needsYou(again!.id)]).toEqual([false, true]);
    const waiting = await runs.pageForJobs({ view: 'needs-you', cutoffAt: new Date(0), after: null, typeIndex: 0, limit: 10 });
    expect(waiting.map((row) => [row.id, row.needsYou])).toEqual([[again!.id, true]]);
    expect(await runs.countForJobs(new Date(0))).toMatchObject({ needsYou: 1 });
    await expect(runs.pageForJobs({ view: 'queue', cutoffAt: new Date(0), after: null, typeIndex: 0, limit: 10 })).resolves.toBeInstanceOf(Array);
  });

  it('imports the changed row through the job, every row read back, dismissals in order, the row itself untouched', async () => {
    const { service, runs, storage } = readAlongIndexJob(db);
    const value = blob(
      {
        [ids.audio]: entry(ids.ebook, 11, { source: 'accepted' }),
        [ids.other]: entry(ids.third, 13, { pairedAt: 'someday', language: 'x'.repeat(40) }),
      },
      { [ids.audio]: [ids.fourth, ids.other, ids.third] },
      { [ids.audio]: [ids.fourth, ids.third] },
    );
    await setLegacyRow(value);

    await service.onApplicationBootstrap();
    await service.kick();

    expect(await storage.isImported()).toBe(true);
    const [done] = (await runs.pageForJobs({ view: 'history', cutoffAt: new Date(Date.now() + 60_000), after: null, typeIndex: 0, limit: 5 })).filter(
      (row) => row.status === 'completed',
    );
    expect(done!.report).toMatchObject({
      import: {
        counts: { pairs: 2, dismissals: 3, suggestions: 2 },
        written: { pairs: 2, dismissals: 3, suggestions: 2 },
        pairedAtReplaced: [String(ids.other)],
        languageDropped: [String(ids.other)],
      },
    });
    expect(await legacyRow()).toBe(value);

    const served = parseReadAlongPairsStore(value);
    const tables = await storage.read([ids.audio, ids.other]);
    expect(tables.pairs[String(ids.audio)]).toEqual({ ...served.pairs[String(ids.audio)], pairedAt: '2026-12-01T10:00:00.000Z' });
    expect(tables.pairs[String(ids.other)]).toMatchObject({ ebookBookId: ids.third, ebookFileId: 13, fileHash: `hash-${run}`, language: null });
    expect(tables.dismissed[String(ids.audio)]).toEqual([ids.fourth, ids.other, ids.third]);
    expect(tables.suggested[String(ids.audio)]).toEqual([ids.fourth, ids.third]);
    expect((await storage.read([ids.suggested])).suggested[String(ids.suggested)]).toEqual([ids.fourth]);

    await service.onApplicationBootstrap();
    expect(await runs.latestImportFailure()).toBeNull();
  });

  it('writes by audiobook under the lock: two changes of one audiobook at once both land, and a big change goes in chunks', async () => {
    const storage = new ReadAlongPairsStorage(db as never);
    expect(await storage.isImported()).toBe(true);
    const next = (store: Awaited<ReturnType<ReadAlongPairsStorage['read']>>) => 800_000_000 + (store.dismissed[String(ids.other)]?.length ?? 0);
    await Promise.all([
      storage.update((store) => dismissReadAlongCandidate(store, ids.other, next(store)), null, [ids.other]),
      storage.update((store) => dismissReadAlongCandidate(store, ids.other, next(store)), null, [ids.other]),
    ]);
    expect((await storage.read([ids.other])).dismissed[String(ids.other)]).toEqual([800_000_000, 800_000_001]);

    const many = Array.from({ length: 2500 }, (_, index) => ids.audio + 100_000 + index);
    touched.push(...many);
    await storage.update(
      (store) => {
        for (const id of many) setReadAlongPair(store, id, { ...entry(ids.ebook, 11), pairedBy: null, source: 'manual' });
      },
      null,
      many,
    );
    expect(
      (
        await db
          .select({ id: schema.readAlongPairs.audiobookBookId })
          .from(schema.readAlongPairs)
          .where(inArray(schema.readAlongPairs.audiobookBookId, many))
      ).length,
    ).toBe(2500);

    const order = Array.from({ length: 1500 }, (_, index) => 700_000_000 + ((index * 7919) % 1500));
    touched.push(ids.suggested);
    await storage.update(
      (store) => {
        for (const ebookBookId of order) dismissReadAlongCandidate(store, ids.suggested, ebookBookId);
      },
      null,
      [ids.suggested],
    );
    expect((await storage.read([ids.suggested])).dismissed[String(ids.suggested)]).toEqual(order);

    const refused = await storage
      .update((store) => setReadAlongPair(store, ids.fourth, entry(ids.ebook, 11)), null, [ids.audio])
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(Error);
    expect(await db.select().from(schema.readAlongPairs).where(eq(schema.readAlongPairs.audiobookBookId, ids.fourth))).toEqual([]);
  });
});
