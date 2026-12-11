/**
 * The bitrate backfill repository against a real Postgres: `book_files.updated_at` has an on-update
 * hook, and the backfill must store the bitrate without moving it or anything else on the row.
 */
import { randomUUID } from 'crypto';

import { eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { AudioBitrateBackfillRepository } from '../src/modules/metadata/audio-bitrate-backfill.repository';

type Db = NodePgDatabase<typeof schema>;

describe('Audio bitrate backfill repository (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  const run = randomUUID().slice(0, 8);
  const libraryIds: number[] = [];

  beforeAll(() => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 2 }));
    db = drizzle(pool, { schema });
  });

  afterAll(async () => {
    if (libraryIds.length) await db.delete(schema.libraries).where(inArray(schema.libraries.id, libraryIds));
    await pool.end();
  });

  it('stores the bitrate and leaves updated_at and every other column as they were', async () => {
    const [library] = await db
      .insert(schema.libraries)
      .values({ name: `bitrate-${run}` })
      .returning({ id: schema.libraries.id });
    libraryIds.push(library.id);
    const [folder] = await db
      .insert(schema.libraryFolders)
      .values({ libraryId: library.id, path: `/e2e/${run}` })
      .returning({ id: schema.libraryFolders.id });
    const [book] = await db
      .insert(schema.books)
      .values({ libraryId: library.id, libraryFolderId: folder.id, folderPath: `/e2e/${run}/book`, status: 'present' })
      .returning({ id: schema.books.id });
    const past = new Date('2025-03-04T05:06:07.000Z');
    const [file] = await db
      .insert(schema.bookFiles)
      .values({
        bookId: book.id,
        libraryFolderId: folder.id,
        absolutePath: `/e2e/${run}/book/part.mp3`,
        relPath: 'book/part.mp3',
        ino: BigInt(990_001),
        sizeBytes: 123_456,
        format: 'mp3',
        role: 'content',
        durationSeconds: 3600,
        createdAt: past,
        updatedAt: past,
      })
      .returning({ id: schema.bookFiles.id });

    const [before] = await db.select().from(schema.bookFiles).where(eq(schema.bookFiles.id, file.id));
    expect(before.updatedAt.toISOString()).toBe(past.toISOString());
    expect(before.bitrateKbps).toBeNull();

    const repository = new AudioBitrateBackfillRepository(db as never);
    expect((await repository.findFilesWithoutBitrate(file.id - 1, 10)).map((row) => row.id)).toEqual([file.id]);

    await repository.writeBitrate(file.id, 128);

    const [after] = await db.select().from(schema.bookFiles).where(eq(schema.bookFiles.id, file.id));
    expect(after.bitrateKbps).toBe(128);
    expect(after.updatedAt.toISOString()).toBe(past.toISOString());
    expect({ ...after, bitrateKbps: null }).toEqual(before);
    expect(await repository.findFilesWithoutBitrate(file.id - 1, 10)).toEqual([]);
  });
});
