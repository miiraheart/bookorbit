/**
 * Proposed moves of read-along pairs against a real Postgres: the index job's pair check never moves
 * a pair to another ebook record, it stores a proposal; a dismissal sticks; a new id in the same
 * record is written; accepting moves the pair under the lock; the schedule's digest only changes
 * when there is something new to check.
 */
import { randomUUID } from 'crypto';

import { eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { setReadAlongPair } from '../src/modules/read-aloud-pairs/read-aloud-pairs-store';
import { ReadAloudPairsRepository } from '../src/modules/read-aloud-pairs/read-aloud-pairs.repository';
import { ReadAlongPairCheckService } from '../src/modules/read-aloud-pairs/read-along-pair-check.service';
import { READ_ALONG_IMPORT_REPORT_KEY, ReadAlongPairsStorage } from '../src/modules/read-aloud-pairs/read-along-pairs.storage';
import { ReadAlongRelinkProposalsRepository } from '../src/modules/read-aloud-pairs/read-along-relink-proposals.repository';
import { ReadAlongRelinkService } from '../src/modules/read-aloud-pairs/read-along-relink.service';

type Db = NodePgDatabase<typeof schema>;

describe('Read-along proposed pair moves (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let pairs: ReadAloudPairsRepository;
  let proposals: ReadAlongRelinkProposalsRepository;
  let check: ReadAlongPairCheckService;
  const run = randomUUID().slice(0, 8);
  const audiobooks: number[] = [];
  const libraryIds: number[] = [];

  async function library(): Promise<{ libraryId: number; folderId: number }> {
    const [lib] = await db
      .insert(schema.libraries)
      .values({ name: `rlp-${run}-${libraryIds.length}` })
      .returning({ id: schema.libraries.id });
    libraryIds.push(lib!.id);
    const [folder] = await db
      .insert(schema.libraryFolders)
      .values({ libraryId: lib!.id, path: `/e2e/${run}/${lib!.id}` })
      .returning({ id: schema.libraryFolders.id });
    return { libraryId: lib!.id, folderId: folder!.id };
  }

  async function book(lib: { libraryId: number; folderId: number }): Promise<number> {
    const [row] = await db
      .insert(schema.books)
      .values({ libraryId: lib.libraryId, libraryFolderId: lib.folderId, folderPath: `/e2e/${run}/${randomUUID()}`, status: 'present' })
      .returning({ id: schema.books.id });
    return row!.id;
  }

  async function epub(lib: { folderId: number }, bookId: number, hash: string): Promise<number> {
    const [row] = await db
      .insert(schema.bookFiles)
      .values({
        bookId,
        libraryFolderId: lib.folderId,
        absolutePath: `/e2e/${run}/${randomUUID()}.epub`,
        ino: BigInt(Math.floor(Math.random() * 1e12)),
        fileHash: hash,
        format: 'epub',
        role: 'content',
      })
      .returning({ id: schema.bookFiles.id });
    return row!.id;
  }

  async function pair(audiobookBookId: number, ebookBookId: number, ebookFileId: number, hash: string): Promise<void> {
    audiobooks.push(audiobookBookId);
    await pairs.update((store) =>
      setReadAlongPair(store, audiobookBookId, {
        ebookBookId,
        ebookFileId,
        fileHash: hash,
        pairedAt: new Date().toISOString(),
        pairedBy: null,
        source: 'manual',
        language: 'fr',
      }),
    );
  }

  async function proposalOf(audiobookBookId: number) {
    const [row] = await proposals.findFor([audiobookBookId]);
    return row ?? null;
  }

  beforeAll(async () => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    const storage = new ReadAlongPairsStorage(db as never);
    if (!(await storage.isImported())) {
      await db
        .insert(schema.readAlongIndexRuns)
        .values({ trigger: 'boot', status: 'completed', report: { [READ_ALONG_IMPORT_REPORT_KEY]: {} }, finishedAt: new Date() });
    }
    proposals = new ReadAlongRelinkProposalsRepository(db as never);
    pairs = new ReadAloudPairsRepository(db as never, storage, proposals);
    check = new ReadAlongPairCheckService(pairs, proposals);
  });

  afterAll(async () => {
    if (audiobooks.length > 0) {
      await db.delete(schema.readAlongRelinkProposals).where(inArray(schema.readAlongRelinkProposals.audiobookBookId, audiobooks));
      await db.delete(schema.readAlongPairs).where(inArray(schema.readAlongPairs.audiobookBookId, audiobooks));
      await db.delete(schema.readAlongDismissals).where(inArray(schema.readAlongDismissals.audiobookBookId, audiobooks));
    }
    if (libraryIds.length > 0) await db.delete(schema.libraries).where(inArray(schema.libraries.id, libraryIds));
    await pool.end();
  });

  it('proposes instead of moving a pair whose file is now in another record, keeps a dismissal, and moves it once accepted', async () => {
    const lib = await library();
    const [audio, first, second] = [await book(lib), await book(lib), await book(lib)];
    const hash = `h${run}a`.slice(0, 32);
    const fileId = await epub(lib, first, hash);
    await pair(audio, first, fileId, hash);
    await db.update(schema.bookFiles).set({ bookId: second }).where(eq(schema.bookFiles.id, fileId));

    const [resolved] = await pairs.resolvePairs([audio]);
    expect(resolved).toMatchObject({ state: 'needs_attention', pair: { ebookBookId: first, ebookFileId: fileId } });

    const before = await pairs.pairCheckFingerprint();
    const counts = await check.run(1, () => Promise.resolve());
    expect(counts.proposed).toBeGreaterThanOrEqual(1);
    expect((await pairs.read()).pairs[String(audio)]).toMatchObject({ ebookBookId: first, ebookFileId: fileId });
    expect(await proposalOf(audio)).toMatchObject({
      status: 'pending',
      reason: 'same_file',
      fromEbookBookId: first,
      fromEbookFileId: fileId,
      toEbookBookId: second,
      toEbookFileId: fileId,
    });
    const afterCheck = await pairs.pairCheckFingerprint();
    expect(afterCheck).not.toBe(before);
    expect(await pairs.pairCheckFingerprint()).toBe(afterCheck);

    await pairs.update((_store, tx) => proposals.dismiss(audio, null as never, tx));
    await check.run(2, () => Promise.resolve());
    expect(await proposalOf(audio)).toMatchObject({ status: 'dismissed', toEbookBookId: second });

    await db.update(schema.readAlongRelinkProposals).set({ status: 'pending' }).where(eq(schema.readAlongRelinkProposals.audiobookBookId, audio));
    const relink = new ReadAlongRelinkService(
      pairs,
      proposals,
      { invalidate: () => undefined } as never,
      { verifyBookAccess: () => Promise.resolve() } as never,
    );
    const user = { id: null } as never;
    const accepted = await relink.accept(audio, { toEbookBookId: second }, user);
    expect(accepted.pair).toMatchObject({ ebookBookId: second, ebookFileId: fileId, language: 'fr' });
    expect(await proposalOf(audio)).toBeNull();
    expect((await pairs.resolvePairs([audio]))[0]).toMatchObject({ state: 'ok', pair: { ebookBookId: second } });
  });

  it('writes the new id of a file found again in the same record, and clears a proposal left by a pair that is gone', async () => {
    const lib = await library();
    const [audio, ebook, orphan] = [await book(lib), await book(lib), await book(lib)];
    const hash = `h${run}b`.slice(0, 32);
    const oldFile = await epub(lib, ebook, hash);
    await pair(audio, ebook, oldFile, hash);
    await db.delete(schema.bookFiles).where(eq(schema.bookFiles.id, oldFile));
    const newFile = await epub(lib, ebook, hash);
    audiobooks.push(orphan);
    await db.insert(schema.readAlongRelinkProposals).values({
      audiobookBookId: orphan,
      fromEbookBookId: ebook,
      fromEbookFileId: oldFile,
      ebookFileHash: hash,
      toEbookBookId: ebook,
      toEbookFileId: newFile,
      reason: 'same_file',
    });

    const counts = await check.run(3, () => Promise.resolve());
    expect(counts.refreshed).toBeGreaterThanOrEqual(1);
    expect((await pairs.read()).pairs[String(audio)]).toMatchObject({ ebookBookId: ebook, ebookFileId: newFile });
    expect(await proposalOf(orphan)).toBeNull();
  });
});
