/**
 * The in-app Goodreads sync against a real Postgres: one unfinished pass per account, a paused pass
 * resumed by the next request, the sweep of silent passes, the Jobs paging, the bounded history, and
 * the matching of list books to library copies the account may see. The unit tests mock these; here
 * their SQL runs.
 */
import { randomUUID } from 'crypto';

import { eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { GoodreadsMatchingRepository } from '../src/modules/goodreads/goodreads-matching.repository';
import { GoodreadsReadSyncRepository } from '../src/modules/goodreads/goodreads-read-sync.repository';
import { GoodreadsSyncRunsRepository } from '../src/modules/goodreads/goodreads-sync-runs.repository';

type Db = NodePgDatabase<typeof schema>;

const NONE = { sourcesDone: 0, sourcesFailed: 0, itemsRead: 0 };

describe('Goodreads sync runs and matching (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let repo: GoodreadsSyncRunsRepository;
  let matching: GoodreadsMatchingRepository;
  const tag = randomUUID().slice(0, 8);
  const userIds: number[] = [];
  const libraryIds: number[] = [];

  async function user(name: string) {
    const [row] = await db
      .insert(schema.users)
      .values({ username: `gr-${tag}-${name}`, name, passwordHash: 'x', active: true, isSuperuser: false })
      .returning({ id: schema.users.id });
    userIds.push(row!.id);
    return row!.id;
  }

  async function book(libraryId: number, folderId: number, title: string, authors: string[], goodreadsId: string | null = null, status = 'present') {
    const [row] = await db
      .insert(schema.books)
      .values({ libraryId, libraryFolderId: folderId, folderPath: `/e2e/${tag}/${randomUUID()}`, status })
      .returning({ id: schema.books.id });
    await db.insert(schema.bookMetadata).values({ bookId: row!.id, title, goodreadsId });
    for (const [index, name] of authors.entries()) {
      // Author names are unique across the server: a random middle word keeps each one new and its surname intact.
      const words = name.split(' ');
      const unique = [...words.slice(0, -1), `x${randomUUID().slice(0, 8)}`, words.at(-1)].join(' ');
      const [author] = await db.insert(schema.authors).values({ name: unique }).returning({ id: schema.authors.id });
      await db.insert(schema.bookAuthors).values({ bookId: row!.id, authorId: author!.id, displayOrder: index });
    }
    return row!.id;
  }

  beforeAll(() => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    repo = new GoodreadsSyncRunsRepository(db as never);
    matching = new GoodreadsMatchingRepository(db as never);
  });

  afterAll(async () => {
    if (userIds.length) await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    if (libraryIds.length) await db.delete(schema.libraries).where(inArray(schema.libraries.id, libraryIds));
    await pool.end();
  });

  it('joins the running pass instead of starting a second one, even when asked twice at once, and notes the second ask', async () => {
    const id = await user('twice');
    const [a, b] = await Promise.all([repo.start(id, 'manual', 2), repo.start(id, 'scheduled', 2)]);
    expect(a.run.id).toBe(b.run.id);
    expect([a.joined, b.joined].sort()).toEqual([false, true]);
    expect((await repo.findByIds([a.run.id]))[0]!.againRequestedAt).not.toBeNull();
  });

  it('pauses a pass, resumes the same row once its wait is over, and ends it once', async () => {
    const id = await user('pause');
    const { run } = await repo.start(id, 'manual', 3);
    const retryAt = new Date(Date.now() - 1000);
    expect(await repo.pauseRun(run.id, retryAt, { sourcesDone: 1, sourcesFailed: 0, itemsRead: 40 })).toMatchObject({
      status: 'paused',
      sourcesDone: 1,
    });
    expect((await repo.duePaused(new Date())).map((row) => row.id)).toContain(run.id);
    expect((await repo.duePaused(new Date(Date.now() - 60_000))).map((row) => row.id)).not.toContain(run.id);

    const resumed = await repo.start(id, 'scheduled', 3);
    expect(resumed).toMatchObject({ joined: false, run: { id: run.id, status: 'running', sourcesDone: 0, retryAt: null, againRequestedAt: null } });
    expect(await repo.finish(run.id, 'completed', null, { sourcesDone: 3, sourcesFailed: 0, itemsRead: 90 })).toMatchObject({ status: 'completed' });
    expect(await repo.finish(run.id, 'failed', 'crashed', NONE)).toBeNull();
    expect(await repo.latest(id)).toMatchObject({ id: run.id, status: 'completed' });
  });

  it('keeps a cancel final: a pause or an end arriving afterwards changes nothing', async () => {
    const id = await user('cancel');
    const { run } = await repo.start(id, 'manual', 1);
    expect(await repo.cancelUnfinished(run.id)).toMatchObject({ status: 'cancelled' });
    expect(await repo.pauseRun(run.id, new Date(), NONE)).toBeNull();
    expect(await repo.finish(run.id, 'completed', null, NONE)).toBeNull();
    const next = await repo.start(id, 'manual', 1);
    expect(next.run.id).not.toBe(run.id);
  });

  it('fails a running pass that stopped reporting and leaves a live one alone', async () => {
    const { run: dead } = await repo.start(await user('silent'), 'manual', 1);
    const { run: alive } = await repo.start(await user('live'), 'manual', 1);
    const old = new Date(Date.now() - 60 * 60_000);
    await db
      .update(schema.goodreadsSyncRuns)
      .set({ heartbeatAt: old })
      .where(inArray(schema.goodreadsSyncRuns.id, [dead.id, alive.id]));

    const failed = await repo.failStale(new Date(Date.now() - 3 * 60_000), [alive.id]);
    expect(failed.map((row) => row.id)).toContain(dead.id);
    expect(failed.map((row) => row.id)).not.toContain(alive.id);
    expect((await repo.findByIds([dead.id]))[0]).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
  });

  it('pages one account’s passes per view and keeps a dismissed failure out of Failed', async () => {
    const id = await user('pages');
    const other = await user('other');
    const { run: failed } = await repo.start(id, 'manual', 2);
    await repo.finish(failed.id, 'failed', 'all_sources_failed', { sourcesDone: 2, sourcesFailed: 2, itemsRead: 0 });
    await repo.start(id, 'manual', 3);
    await repo.start(other, 'manual', 3);
    const query = { owner: { id }, cutoffAt: new Date(Date.now() - 86_400_000), after: null, typeIndex: 13, limit: 50 };

    const queue = await repo.pageForJobs({ ...query, view: 'queue' });
    expect(queue.map((row) => row.userId)).toEqual([id]);
    expect((await repo.pageForJobs({ ...query, view: 'failed' })).map((row) => row.id)).toEqual([failed.id]);
    expect(await repo.countForJobs({ id }, query.cutoffAt)).toEqual({ running: 1, paused: 0, failed: 1 });

    await repo.dismiss(failed.id);
    expect(await repo.pageForJobs({ ...query, view: 'failed' })).toEqual([]);
    expect((await repo.pageForJobs({ ...query, view: 'history' })).map((row) => row.id)).toEqual([failed.id]);
  });

  it('prunes ended passes past the cutoff beyond the newest of each account, never an unfinished one', async () => {
    const id = await user('prune');
    const ended: number[] = [];
    for (let i = 0; i < 3; i++) {
      const { run } = await repo.start(id, 'scheduled', 1);
      await repo.finish(run.id, 'completed', null, NONE);
      ended.push(run.id);
    }
    const { run: open } = await repo.start(id, 'scheduled', 1);
    await db
      .update(schema.goodreadsSyncRuns)
      .set({ finishedAt: new Date(Date.now() - 200 * 86_400_000) })
      .where(inArray(schema.goodreadsSyncRuns.id, ended));

    await repo.prune(new Date(Date.now() - 90 * 86_400_000), 2);
    const left = (
      await db.select({ id: schema.goodreadsSyncRuns.id }).from(schema.goodreadsSyncRuns).where(eq(schema.goodreadsSyncRuns.userId, id))
    ).map((row) => row.id);
    expect(left.sort((a, b) => a - b)).toEqual([ended[2]!, open.id].sort((a, b) => a - b));
  });

  it('matches list books by Goodreads id, then by title key and author surname, only among present copies she may see', async () => {
    const libs = await db
      .insert(schema.libraries)
      .values([{ name: `gr-sync-${tag}` }, { name: `gr-sync-hidden-${tag}` }])
      .returning({ id: schema.libraries.id });
    libraryIds.push(...libs.map((lib) => lib.id));
    const folders = await db
      .insert(schema.libraryFolders)
      .values(libs.map((lib) => ({ libraryId: lib.id, path: `/e2e/${tag}/${lib.id}` })))
      .returning({ id: schema.libraryFolders.id, libraryId: schema.libraryFolders.libraryId });
    const [seen, hidden] = folders;
    const byId = await book(seen!.libraryId, seen!.id, 'Some Other Title', ['Nobody'], `gr${tag}1`);
    const byTitle = await book(seen!.libraryId, seen!.id, 'L’Étranger (Folio #2)', ['Albert Camus']);
    const audio = await book(seen!.libraryId, seen!.id, 'l etranger', ['A. Camus']);
    await book(seen!.libraryId, seen!.id, 'L’Étranger', ['Someone Else']);
    await book(seen!.libraryId, seen!.id, 'L’Étranger', ['Albert Camus'], null, 'missing');
    const elsewhere = await book(hidden!.libraryId, hidden!.id, 'L’Étranger', ['Albert Camus']);
    const ligature = await book(seen!.libraryId, seen!.id, 'Cœur de pierre', ['Anne Dœuf']);

    const wanted = [
      { goodreadsId: `gr${tag}1`, title: 'Unrelated', authors: [] },
      { goodreadsId: `gr${tag}2`, title: 'L’étranger: roman', authors: ['Albert Camus'] },
      { goodreadsId: `gr${tag}3`, title: 'Nothing Like It', authors: ['Camus'] },
      { goodreadsId: `gr${tag}4`, title: 'Cœur de Pierre (Les Pierres #1)', authors: ['Anne Dœuf'] },
    ];
    const seenOnly = await matching.match(wanted, [seen!.libraryId]);
    expect(seenOnly.get(`gr${tag}1`)).toEqual([byId]);
    expect(seenOnly.get(`gr${tag}2`)).toEqual([byTitle, audio].sort((a, b) => a - b));
    expect(seenOnly.has(`gr${tag}3`)).toBe(false);
    expect(seenOnly.get(`gr${tag}4`)).toEqual([ligature]);

    const everywhere = await matching.match(wanted, null);
    expect(everywhere.get(`gr${tag}2`)).toContain(elsewhere);
    expect(await matching.match(wanted, [])).toEqual(new Map());
  });

  it('finds the copies of her read-shelf books still unread and never marked, and claims each copy once', async () => {
    const readSync = new GoodreadsReadSyncRepository(db as never);
    const id = await user('reader');
    const [lib] = await db
      .insert(schema.libraries)
      .values({ name: `gr-read-${tag}` })
      .returning({ id: schema.libraries.id });
    libraryIds.push(lib!.id);
    const [folder] = await db
      .insert(schema.libraryFolders)
      .values({ libraryId: lib!.id, path: `/e2e/${tag}/read` })
      .returning({ id: schema.libraryFolders.id });
    const fresh = await book(lib!.id, folder!.id, 'Fresh', []);
    const handSet = await book(lib!.id, folder!.id, 'Hand Set', []);
    const already = await book(lib!.id, folder!.id, 'Already Read', []);
    const toRead = await book(lib!.id, folder!.id, 'On To Read', []);
    await db.insert(schema.userBookStatus).values([
      { userId: id, bookId: handSet, status: 'unread', source: 'manual' },
      { userId: id, bookId: already, status: 'read', source: 'manual' },
    ]);
    const [own] = await db.insert(schema.goodreadsSources).values({ userId: id, slug: 'me', kind: 'user', name: 'Mine', own: true }).returning();
    const items = await db
      .insert(schema.goodreadsItems)
      .values([
        { sourceId: own!.id, userId: id, itemKey: 'a', title: 'Fresh (Series #1)', authors: [], shelves: ['read'], searchText: 'Fresh' },
        { sourceId: own!.id, userId: id, itemKey: 'b', title: 'Hand Set', authors: [], shelves: ['read', 'favourites'], searchText: 'Hand Set' },
        { sourceId: own!.id, userId: id, itemKey: 'c', title: 'Already Read', authors: [], shelves: ['read'], searchText: 'Already' },
        { sourceId: own!.id, userId: id, itemKey: 'd', title: 'On To Read', authors: [], shelves: ['to-read'], searchText: 'To Read' },
      ])
      .returning({ id: schema.goodreadsItems.id, key: schema.goodreadsItems.itemKey });
    const itemOf = new Map(items.map((row) => [row.key, row.id]));
    await db.insert(schema.goodreadsItemBooks).values([
      { itemId: itemOf.get('a')!, bookId: fresh },
      { itemId: itemOf.get('b')!, bookId: handSet },
      { itemId: itemOf.get('c')!, bookId: already },
      { itemId: itemOf.get('d')!, bookId: toRead },
    ]);

    const found = await readSync.candidates(id, [lib!.id]);
    expect(found.map((row) => [row.bookId, row.status, row.source, row.goodreadsTitle])).toEqual([
      [fresh, null, null, 'Fresh (Series #1)'],
      [handSet, 'unread', 'manual', 'Hand Set'],
    ]);
    expect(await readSync.candidates(id, [])).toEqual([]);
    expect(await readSync.ownSource(id)).toMatchObject({ id: own!.id, readSyncConfirmedAt: null });

    const claimed = await readSync.claim(id, found[0]!, 'catch-up', null);
    expect(claimed).toMatchObject({ bookId: fresh, trigger: 'catch-up', toStatus: 'read' });
    expect(await readSync.claim(id, found[0]!, 'sync', null)).toBeNull();
    expect((await readSync.candidates(id, null)).map((row) => row.bookId)).toEqual([handSet]);
    expect((await readSync.log(id)).map((row) => row.bookId)).toEqual([fresh]);

    expect(await readSync.latestReadFinished(id, handSet)).toBe(false);
    await db
      .insert(schema.readingAttempts)
      .values({ userId: id, bookId: handSet, startedOn: '2025-01-01', endedOn: '2025-02-01', outcome: 'completed', origin: 'manual' });
    expect(await readSync.latestReadFinished(id, handSet)).toBe(true);

    await readSync.release(claimed!.id);
    expect((await readSync.candidates(id, null)).map((row) => row.bookId)).toEqual([fresh, handSet]);
    await db.delete(schema.users).where(eq(schema.users.id, id));
  });
});
