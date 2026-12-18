/**
 * The similar-books search against a real pgvector HNSW index. The nearest books sit in a library the
 * reader cannot open, so the index's default 40-row scan finds none she may see once the filters run; the
 * repository's wider, iterative scan still returns the full 100 candidates from the library she can open.
 */
import { randomUUID } from 'crypto';

import { inArray, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { RecommendationRepository } from '../src/modules/recommendation/recommendation.repository';

type Db = NodePgDatabase<typeof schema>;

const DIMENSIONS = 256;
const HIDDEN_BOOKS = 300;
const SHOWN_BOOKS = 150;

/** A unit-ish vector leaning on the first slot by `lean`, the rest a fixed pseudo-random spread. */
function vector(seed: number, lean: number): number[] {
  let state = seed * 2654435761;
  return Array.from({ length: DIMENSIONS }, (_, index) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    const noise = (state / 2147483648 - 0.5) * 0.2;
    return index === 0 ? lean : noise;
  });
}

describe('Similar books ANN search (e2e)', { timeout: 120_000 }, () => {
  let pool: Pool;
  let db: Db;
  let repo: RecommendationRepository;
  const run = randomUUID().slice(0, 8);
  const libraryIds: number[] = [];
  const query = vector(0, 1);

  async function seedLibrary(name: string, count: number, lean: number): Promise<number> {
    const [library] = await db
      .insert(schema.libraries)
      .values({ name: `ann-${name}-${run}` })
      .returning({ id: schema.libraries.id });
    libraryIds.push(library!.id);
    const [folder] = await db
      .insert(schema.libraryFolders)
      .values({ libraryId: library!.id, path: `/e2e/ann/${run}/${name}` })
      .returning({ id: schema.libraryFolders.id });
    const bookRows = await db
      .insert(schema.books)
      .values(
        Array.from({ length: count }, (_, index) => ({
          libraryId: library!.id,
          libraryFolderId: folder!.id,
          folderPath: `/e2e/ann/${run}/${name}/${index}`,
        })),
      )
      .returning({ id: schema.books.id });
    await db
      .insert(schema.bookMetadata)
      .values(bookRows.map((row, index) => ({ bookId: row.id, title: `${name} ${index}`, embedding: vector(row.id, lean) })));
    return library!.id;
  }

  beforeAll(async () => {
    // The planner would sort a few hundred rows by hand; with no seq scan and no sort it must walk the HNSW index, as on a real library.
    pool = new Pool({ ...createPostgresClientConfig(process.env.DATABASE_URL!, { max: 2 }), options: '-c enable_seqscan=off -c enable_sort=off' });
    db = drizzle(pool, { schema });
    repo = new RecommendationRepository(db as never);
    await seedLibrary('hidden', HIDDEN_BOOKS, 1);
    await seedLibrary('shown', SHOWN_BOOKS, 0.3);
    await db.execute(sql`ANALYZE book_metadata`);
  });

  afterAll(async () => {
    if (libraryIds.length) await db.delete(schema.libraries).where(inArray(schema.libraries.id, libraryIds));
    await pool.end();
  });

  it('finds no book of the open library within the default 40-row scan, the premise of the fix', async () => {
    const vec = `[${query.join(',')}]`;
    const rows = await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL hnsw.ef_search = 40`);
      await tx.execute(sql`SET LOCAL hnsw.iterative_scan = off`);
      return tx.execute<{ book_id: number }>(sql`
        select bm.book_id from book_metadata bm join books b on b.id = bm.book_id
        where b.library_id = ${libraryIds[1]} and bm.embedding is not null
        order by bm.embedding <=> ${vec}::vector limit 100`);
    });
    expect(rows.rows.length).toBeLessThan(100);
  });

  it('returns the full 100 candidates from the library she can open', async () => {
    const candidates = await repo.findAnnCandidates(query, null, [libraryIds[1]!]);
    expect(candidates).toHaveLength(100);
    expect(new Set(candidates.map((candidate) => candidate.bookId)).size).toBe(100);
  });
});
