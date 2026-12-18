/**
 * The read-along pair tables against a real Postgres: the old settings row read into them once, with
 * its count checked and the row left as it was, and every later write changing only its own rows.
 */
import { randomUUID } from 'crypto';

import { eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { dismissReadAlongCandidate, READ_ALOUD_PAIRS_SETTING_KEY, setReadAlongPair } from '../src/modules/read-aloud-pairs/read-aloud-pairs-store';
import { READ_ALONG_IMPORT_REPORT_KEY, ReadAlongPairsStorage } from '../src/modules/read-aloud-pairs/read-along-pairs.storage';

type Db = NodePgDatabase<typeof schema>;

describe('Read-along pair tables (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let previousRow: string | null = null;
  const run = randomUUID().slice(0, 8);
  const bookIds: number[] = [];

  async function book(): Promise<number> {
    const [library] = await db
      .insert(schema.libraries)
      .values({ name: `rap-${run}-${bookIds.length}` })
      .returning({ id: schema.libraries.id });
    const [folder] = await db
      .insert(schema.libraryFolders)
      .values({ libraryId: library!.id, path: `/e2e/${run}/${library!.id}` })
      .returning({ id: schema.libraryFolders.id });
    const [row] = await db
      .insert(schema.books)
      .values({ libraryId: library!.id, libraryFolderId: folder!.id, folderPath: `/e2e/${run}/${randomUUID()}`, status: 'present' })
      .returning({ id: schema.books.id });
    bookIds.push(row!.id);
    return row!.id;
  }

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

  beforeAll(async () => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    previousRow = await legacyRow();
  });

  afterAll(async () => {
    await db.delete(schema.readAlongPairs).where(inArray(schema.readAlongPairs.audiobookBookId, bookIds));
    await db.delete(schema.readAlongDismissals).where(inArray(schema.readAlongDismissals.audiobookBookId, bookIds));
    await db.delete(schema.readAlongSuggestions).where(inArray(schema.readAlongSuggestions.audiobookBookId, bookIds));
    if (previousRow === null) await db.delete(schema.appSettings).where(eq(schema.appSettings.key, READ_ALOUD_PAIRS_SETTING_KEY));
    else await setLegacyRow(previousRow);
    await pool.end();
  });

  it('imports the old row once, leaves it untouched, and a second import writes nothing', async () => {
    const [audio, ebook, otherEbook] = [await book(), await book(), await book()];
    const value = JSON.stringify({
      version: 1,
      pairs: {
        [audio]: {
          ebookBookId: ebook,
          ebookFileId: 987654,
          fileHash: 'hash-e2e',
          pairedAt: '2026-12-01T10:00:00.000Z',
          pairedBy: null,
          language: 'fr',
        },
      },
      dismissed: { [audio]: [otherEbook] },
      suggested: {},
    });
    await setLegacyRow(value);
    const storage = new ReadAlongPairsStorage(db as never);

    const plan = await storage.planImport();
    expect(plan.balanced).toBe(true);
    const first = await storage.writeImport(plan);
    expect(first.pairs).toBeGreaterThanOrEqual(1);
    const second = await storage.writeImport(plan);
    expect(second).toEqual({ pairs: 0, dismissals: 0, suggestions: 0 });
    expect(await legacyRow()).toBe(value);

    const [pair] = await db.select().from(schema.readAlongPairs).where(eq(schema.readAlongPairs.audiobookBookId, audio));
    expect(pair).toMatchObject({ ebookBookId: ebook, ebookFileId: 987654, ebookFileHash: 'hash-e2e', language: 'fr', source: 'manual' });
    expect(pair!.pairedAt.toISOString()).toBe('2026-12-01T10:00:00.000Z');
  });

  it('reads and writes through the tables once imported, changing only the rows that moved', async () => {
    const storage = new ReadAlongPairsStorage(db as never);
    if (!(await storage.isImported())) {
      await db
        .insert(schema.readAlongIndexRuns)
        .values({ trigger: 'boot', status: 'completed', report: { [READ_ALONG_IMPORT_REPORT_KEY]: {} }, finishedAt: new Date() });
    }
    const [audio, ebook, dismissed] = [await book(), await book(), await book()];
    const users = await db.select({ id: schema.users.id }).from(schema.users).limit(1);
    const actor = users[0]?.id ?? null;

    await storage.update((store) => {
      setReadAlongPair(store, audio, {
        ebookBookId: ebook,
        ebookFileId: 1,
        fileHash: null,
        pairedAt: new Date().toISOString(),
        pairedBy: actor,
        source: 'manual',
        language: null,
      });
      dismissReadAlongCandidate(store, audio, dismissed);
    }, actor);

    const read = await storage.read();
    expect(read.pairs[String(audio)]).toMatchObject({ ebookBookId: ebook });
    expect(read.dismissed[String(audio)]).toEqual([dismissed]);
    const [dismissal] = await db.select().from(schema.readAlongDismissals).where(eq(schema.readAlongDismissals.audiobookBookId, audio));
    expect(dismissal!.dismissedBy).toBe(actor);

    await Promise.all([
      storage.update((store) => {
        delete store.pairs[String(audio)];
      }),
      storage.update((store) => {
        store.dismissed[String(audio)] = [];
      }),
    ]);
    const after = await storage.read();
    expect(after.pairs[String(audio)]).toBeUndefined();
    expect(after.dismissed[String(audio)]).toBeUndefined();
  });
});
