/**
 * Bulk requests and "complete" books against a real Postgres: the queue's order and resume after a
 * restart, the batch stop, and a "complete" carried from its requests to a ready read-along by
 * reading what the database says at each step, across a restart of the service.
 */
import { randomUUID } from 'crypto';

import { asc, eq, inArray, or, TransactionRollbackError } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { Permission } from '@bookorbit/types';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { BookCompletionRepository } from '../src/modules/book-complete/book-completion.repository';
import { mergeBookCompletionRows } from '../src/modules/book-consolidation/book-completion-merge';
import { BookCompletionService } from '../src/modules/book-complete/book-completion.service';
import { BookRequestBulkRepository } from '../src/modules/book-complete/book-request-bulk.repository';
import { BookRequestBulkService } from '../src/modules/book-complete/book-request-bulk.service';
import { ReadAloudPairsRepository } from '../src/modules/read-aloud-pairs/read-aloud-pairs.repository';

type Db = NodePgDatabase<typeof schema>;

describe('Bulk requests and complete books (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let bulk: BookRequestBulkRepository;
  let completions: BookCompletionRepository;
  const run = randomUUID().slice(0, 8);
  const userIds: number[] = [];
  const libraryIds: number[] = [];

  async function user(name: string) {
    const [row] = await db
      .insert(schema.users)
      .values({ username: `gc-${run}-${name}`, name, passwordHash: 'x' })
      .returning({ id: schema.users.id });
    userIds.push(row!.id);
    return row!.id;
  }

  async function library() {
    const [row] = await db
      .insert(schema.libraries)
      .values({ name: `gc-${run}-${libraryIds.length}` })
      .returning({ id: schema.libraries.id });
    libraryIds.push(row!.id);
    const [folder] = await db
      .insert(schema.libraryFolders)
      .values({ libraryId: row!.id, path: `/e2e/${run}/${row!.id}` })
      .returning({ id: schema.libraryFolders.id });
    return { libraryId: row!.id, folderId: folder!.id };
  }

  async function book(where: { libraryId: number; folderId: number }, files: { format: string; role?: string; overlay?: boolean }[]) {
    const folderPath = `/e2e/${run}/${randomUUID()}`;
    const [row] = await db
      .insert(schema.books)
      .values({ libraryId: where.libraryId, libraryFolderId: where.folderId, folderPath, status: 'present' })
      .returning({ id: schema.books.id });
    const ids: number[] = [];
    for (const [index, file] of files.entries()) {
      const [inserted] = await db
        .insert(schema.bookFiles)
        .values({
          bookId: row!.id,
          libraryFolderId: where.folderId,
          absolutePath: `${folderPath}/f${index}.${file.format}`,
          ino: BigInt(row!.id * 100 + index),
          format: file.format,
          role: file.role ?? 'content',
          mediaOverlayAvailable: file.overlay ?? false,
        })
        .returning({ id: schema.bookFiles.id });
      ids.push(inserted!.id);
    }
    return { bookId: row!.id, fileIds: ids };
  }

  /**
   * Runs a queue test on the real queue inside a transaction that is rolled back at the end. Every item
   * left open before it is closed inside the transaction only, so the test sees just the batches it
   * creates, and nothing other tests or other runs left in the shared database is ever changed.
   */
  async function onOwnQueue(body: (queue: BookRequestBulkRepository) => Promise<void>) {
    const items = schema.bookRequestBulkItems;
    try {
      await db.transaction(async (tx) => {
        await tx
          .update(items)
          .set({ status: 'done' })
          .where(inArray(items.status, ['running', 'queued']));
        await body(new BookRequestBulkRepository(tx as never));
        tx.rollback();
      });
    } catch (error) {
      if (!(error instanceof TransactionRollbackError)) throw error;
    }
  }

  /** Another user's batch with one item running and one queued, which every queue test must leave as it is. */
  async function bystander(name: string) {
    const owner = await user(`${name}-bystander`);
    const batchId = await bulk.createBatch(owner, 'ebook', [
      { key: 'o1', title: 'Other 1' },
      { key: 'o2', title: 'Other 2' },
    ]);
    await bulk.markRunning((await bulk.findBatch(batchId))!.items[0]!.id);
    return batchId;
  }

  async function itemsOf(batchId: number) {
    const items = schema.bookRequestBulkItems;
    return db.select().from(items).where(eq(items.batchId, batchId)).orderBy(asc(items.id));
  }

  async function request(userId: number, mediaKind: 'ebook' | 'audiobook', status: string) {
    const [row] = await db
      .insert(schema.bookRequests)
      .values({ userId, mediaKind, title: `Circe ${run}`, status: status as never, dedupeKey: `gc-${run}-${randomUUID()}` })
      .returning({ id: schema.bookRequests.id });
    return row!.id;
  }

  beforeAll(() => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    bulk = new BookRequestBulkRepository(db as never);
    completions = new BookCompletionRepository(db as never);
  });

  afterAll(async () => {
    if (libraryIds.length) await db.delete(schema.libraries).where(inArray(schema.libraries.id, libraryIds));
    if (userIds.length) await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    await pool.end();
  });

  it('works a running item first, then queued ones by position then batch, and never a stopped batch', async () => {
    const owner = await user('queue');
    const others = await bystander('queue');
    const othersBefore = await itemsOf(others);

    await onOwnQueue(async (queue) => {
      const first = await queue.createBatch(owner, 'ebook', [
        { key: 'a', title: 'A' },
        { key: 'b', title: 'B' },
      ]);
      const second = await queue.createBatch(owner, 'audiobook', [{ key: 'c', title: 'C' }]);
      const stopped = await queue.createBatch(owner, 'ebook', [{ key: 'd', title: 'D' }]);
      await queue.stopBatch(stopped, 'selfServeLimit', () => [
        { mediaKind: 'ebook', outcome: 'skipped', reason: 'selfServeLimit', requestId: null, requestVisible: false, bookId: null, message: null },
      ]);

      const secondItem = (await queue.findBatch(second))!.items[0]!;
      await queue.markRunning(secondItem.id);
      expect((await queue.nextItem())!.item.id).toBe(secondItem.id);

      await queue.finishItem(secondItem.id, [], null);
      const next = (await queue.nextItem())!;
      expect([next.batch.id, next.item.payload.key]).toEqual([first, 'a']);

      const closed = await queue.findBatch(stopped);
      expect(closed!.batch.stoppedReason).toBe('selfServeLimit');
      expect(closed!.items.map((item) => [item.status, item.halves[0]?.reason])).toEqual([['done', 'selfServeLimit']]);
    });

    expect(await itemsOf(others)).toEqual(othersBefore);
  });

  it('passes over the items set aside, a running one included', async () => {
    const owner = await user('aside');
    await onOwnQueue(async (queue) => {
      const batchId = await queue.createBatch(owner, 'ebook', [
        { key: 'x', title: 'X' },
        { key: 'y', title: 'Y' },
      ]);
      const [x, y] = (await queue.findBatch(batchId))!.items;
      await queue.markRunning(x!.id);
      expect((await queue.nextItem([x!.id]))!.item.id).toBe(y!.id);
      expect(await queue.nextItem([x!.id, y!.id])).toBeNull();
    });
  });

  it('counts the items of a batch still open, and tells a stopped batch from a finished one', async () => {
    const owner = await user('progress');
    const batch = await bulk.createBatch(owner, 'ebook', [
      { key: 'p1', title: 'P1' },
      { key: 'p2', title: 'P2' },
    ]);
    const [p1, p2] = (await bulk.findBatch(batch))!.items;
    expect(await bulk.batchProgress(batch)).toEqual({ open: 2, stoppedReason: null });

    await bulk.markRunning(p1!.id);
    await bulk.finishItem(p1!.id, [], null);
    expect(await bulk.batchProgress(batch)).toEqual({ open: 1, stoppedReason: null });

    await bulk.finishItem(p2!.id, [], null);
    expect(await bulk.batchProgress(batch)).toEqual({ open: 0, stoppedReason: null });

    const stopped = await bulk.createBatch(owner, 'ebook', [{ key: 'p3', title: 'P3' }]);
    await bulk.stopBatch(stopped, 'selfServeLimit', () => []);
    expect(await bulk.batchProgress(stopped)).toEqual({ open: 0, stoppedReason: 'selfServeLimit' });
  });

  it('keeps one outage clock on every open batch, whichever of them ends first', async () => {
    const owner = await user('outage');
    const others = await bystander('outage');
    const since = new Date('2026-12-24T10:00:00.000Z');
    const clockOf = async (queue: BookRequestBulkRepository, id: number) => (await queue.findBatch(id))!.batch.outageSince;

    await onOwnQueue(async (queue) => {
      expect(await queue.findOutageSince()).toBeNull();
      const first = await queue.createBatch(owner, 'ebook', [{ key: 'a', title: 'A' }]);
      const second = await queue.createBatch(owner, 'ebook', [{ key: 'b', title: 'B' }]);
      const stopped = await queue.createBatch(owner, 'ebook', [{ key: 'c', title: 'C' }]);
      await queue.stopBatch(stopped, 'selfServeLimit', () => []);

      await queue.markOutage(since);
      expect(await Promise.all([first, second, stopped].map((id) => clockOf(queue, id)))).toEqual([since, since, null]);
      expect(await queue.findOutageSince()).toEqual(since);

      const [item] = (await queue.findBatch(first))!.items;
      await queue.finishItem(item!.id, [], null);
      expect(await queue.findOutageSince()).toEqual(since);
      await queue.stopBatch(second, 'selfServeLimit', () => []);
      expect(await queue.findOutageSince()).toBeNull();

      const later = await queue.createBatch(owner, 'ebook', [{ key: 'd', title: 'D' }], since);
      expect(await clockOf(queue, later)).toEqual(since);
      await queue.clearOutage();
      expect(await Promise.all([first, second, later].map((id) => clockOf(queue, id)))).toEqual([null, null, null]);
    });

    expect((await bulk.findBatch(others))!.batch.outageSince).toBeNull();
  });

  it('takes turns between batches: the next queued item is the earliest position of any batch', async () => {
    const owner = await user('turns');
    const other = await user('turns-other');
    const others = await bystander('turns');
    const othersBefore = await itemsOf(others);

    await onOwnQueue(async (queue) => {
      const long = await queue.createBatch(owner, 'ebook', [
        { key: 'l1', title: 'L1' },
        { key: 'l2', title: 'L2' },
        { key: 'l3', title: 'L3' },
      ]);
      const short = await queue.createBatch(other, 'ebook', [{ key: 's1', title: 'S1' }]);
      const order: [number, string][] = [];
      for (let turn = 0, next = await queue.nextItem(); next && turn < 10; turn++, next = await queue.nextItem()) {
        order.push([next.batch.id, next.item.payload.key]);
        await queue.finishItem(next.item.id, [], null);
      }
      expect(order).toEqual([
        [long, 'l1'],
        [short, 's1'],
        [long, 'l2'],
        [long, 'l3'],
      ]);
    });

    expect(await itemsOf(others)).toEqual(othersBefore);
  });

  it('gives up on a complete still under way after a month, and only on that one', async () => {
    const owner = await user('expire');
    const monthAgo = new Date(Date.now() - 31 * 24 * 60 * 60_000);
    const insert = (state: 'building' | 'attention' | 'waiting', createdAt: Date) =>
      db
        .insert(schema.bookCompletions)
        .values({ userId: owner, title: 'Old', state, createdAt })
        .returning({ id: schema.bookCompletions.id })
        .then(([row]) => row!.id);
    const stale = await insert('building', monthAgo);
    const stopped = await insert('attention', monthAgo);
    const recent = await insert('waiting', new Date());

    const expired = await completions.expireStale('EXPIRED');

    expect(expired).toContain(stale);
    expect(expired).not.toContain(stopped);
    expect(expired).not.toContain(recent);
    const rows = await db
      .select()
      .from(schema.bookCompletions)
      .where(inArray(schema.bookCompletions.id, [stale, stopped, recent]));
    const byId = new Map(rows.map((row) => [row.id, [row.state, row.reason]]));
    expect(byId.get(stale)).toEqual(['failed', 'EXPIRED']);
    expect(byId.get(stopped)).toEqual(['attention', null]);
    expect(byId.get(recent)).toEqual(['waiting', null]);
  });

  it('never gives up on a month-old complete whose job still runs or ended well, and keeps following it', async () => {
    const owner = await user('expire-job');
    const where = await library();
    const monthAgo = new Date(Date.now() - 31 * 24 * 60 * 60_000);
    // One active job per book is allowed, so each job reads its own audiobook.
    const job = async (status: 'processing' | 'awaiting_review' | 'completed' | 'failed') => {
      const audio = await book(where, [{ format: 'm4b' }]);
      const [row] = await db
        .insert(schema.readAloudJobs)
        .values({
          bookId: audio.bookId,
          requestedByUserId: owner,
          status,
          input: {
            epubFileId: 1,
            audioFileIds: [audio.fileIds[0]!],
            language: 'en',
            granularity: 'sentence',
            sourceBytes: 1,
            replaceFileId: null,
            sourceHashes: {},
          },
        })
        .returning({ id: schema.readAloudJobs.id });
      return row!.id;
    };
    const completion = async (state: 'building' | 'review' | 'pairing', readAlongJobId: string) => {
      const [row] = await db
        .insert(schema.bookCompletions)
        .values({ userId: owner, title: 'Old', state, readAlongJobId, createdAt: monthAgo })
        .returning({ id: schema.bookCompletions.id });
      return row!.id;
    };
    const running = await completion('building', await job('processing'));
    const waiting = await completion('review', await job('awaiting_review'));
    const repairing = await completion('pairing', await job('processing'));
    const published = await completion('review', await job('completed'));
    const ended = await completion('building', await job('failed'));

    const expired = await completions.expireStale('EXPIRED');

    for (const kept of [running, waiting, repairing, published]) expect(expired).not.toContain(kept);
    expect(expired).toContain(ended);
    const open = (await completions.findOpen()).map((row) => row.id);
    expect(open).toEqual(expect.arrayContaining([running, waiting, repairing, published]));
    expect(open).not.toContain(ended);
  });

  it('resumes a batch after a restart, sending first the item caught mid-submit', async () => {
    const owner = await user('resume');
    const others = await bystander('resume');
    const othersBefore = await itemsOf(others);
    // After each book the queue waits while its request searches, so each title gets a request of this test's own.
    const ownRequests = new Map([
      ['X', await request(owner, 'ebook', 'pending')],
      ['Y', await request(owner, 'ebook', 'pending')],
    ]);

    await onOwnQueue(async (queue) => {
      const batchId = await queue.createBatch(owner, 'ebook', [
        { key: 'x', title: 'X' },
        { key: 'y', title: 'Y' },
      ]);
      const { items } = (await queue.findBatch(batchId))!;
      // The second item was caught mid-submit, so the queue's running-first rule, not position, sends it first.
      await queue.markRunning(items[1]!.id);

      const sent: string[] = [];
      const requests = {
        checkAvailability: (queries: unknown[]) =>
          Promise.resolve(queries.map(() => ({ ownedBookId: null, existingRequestId: null, existingRequestStatus: null, alreadySubscribed: false }))),
        submit: (dto: { title: string }) => {
          sent.push(dto.title);
          return Promise.resolve({ request: { id: ownRequests.get(dto.title)!, userId: owner }, subscribed: dto.title === 'Y' });
        },
      };
      const restarted = new BookRequestBulkService(
        queue,
        requests as never,
        { findActingUser: () => Promise.resolve(requester(owner, [Permission.BookRequestAccess])) } as never,
        {} as never,
        { getBookRequestPreferences: () => Promise.resolve({ defaultLanguage: 'en' }) } as never,
      );
      restarted.sleep = () => Promise.resolve();
      await restarted.kick();

      expect(sent).toEqual(['Y', 'X']);
      const done = await queue.findBatch(batchId);
      expect(done!.items.map((item) => [item.payload.key, item.status, item.halves[0]?.outcome])).toEqual([
        ['x', 'done', 'requested'],
        ['y', 'done', 'requested'],
      ]);
    });

    expect(await itemsOf(others)).toEqual(othersBefore);
  });

  it('finds the requests an item made, never one made by hand, joined, or made by another item or user', async () => {
    const mine = await user('own-mine');
    const theirs = await user('own-theirs');
    const batchId = await bulk.createBatch(mine, 'both', [
      { key: 'own-a', title: 'Own A' },
      { key: 'own-b', title: 'Own B' },
    ]);
    const [a, b] = (await bulk.findBatch(batchId))!.items;
    const madeBy = async (itemId: number, mediaKind: 'ebook' | 'audiobook') => {
      const id = await request(mine, mediaKind, 'searching');
      await db.update(schema.bookRequests).set({ bulkItemId: itemId }).where(eq(schema.bookRequests.id, id));
      return id;
    };
    const ebook = await madeBy(a!.id, 'ebook');
    const audiobook = await madeBy(a!.id, 'audiobook');
    const other = await madeBy(b!.id, 'ebook');
    const byHand = await request(mine, 'ebook', 'searching');
    const joined = await request(theirs, 'audiobook', 'searching');
    const unjoined = await request(theirs, 'ebook', 'searching');
    const theirBatch = await bulk.createBatch(theirs, 'ebook', [{ key: 'own-c', title: 'Own C' }]);
    const [c] = (await bulk.findBatch(theirBatch))!.items;
    const theirOwn = await request(theirs, 'ebook', 'searching');
    await db.update(schema.bookRequests).set({ bulkItemId: c!.id }).where(eq(schema.bookRequests.id, theirOwn));
    await db.insert(schema.bookRequestSubscribers).values({ requestId: joined, userId: mine });

    expect(await bulk.findItemRequests(a!.id)).toEqual([
      { id: ebook, mediaKind: 'ebook' },
      { id: audiobook, mediaKind: 'audiobook' },
    ]);
    expect(await bulk.findItemRequests(b!.id)).toEqual([{ id: other, mediaKind: 'ebook' }]);
    expect(await bulk.findItemRequests(c!.id)).toEqual([{ id: theirOwn, mediaKind: 'ebook' }]);
    const found = (await Promise.all([a, b].map((item) => bulk.findItemRequests(item!.id)))).flat().map((row) => row.id);
    for (const id of [byHand, joined, unjoined, theirOwn]) expect(found).not.toContain(id);

    await db.delete(schema.bookRequestBulkBatches).where(eq(schema.bookRequestBulkBatches.id, batchId));
    const [kept] = await db.select().from(schema.bookRequests).where(eq(schema.bookRequests.id, ebook));
    expect(kept!.bulkItemId).toBeNull();
  });

  it('reads links, the plain EPUB and the newest job the way a step needs them', async () => {
    const where = await library();
    const ebook = await book(where, [{ format: 'kepub' }, { format: 'epub', overlay: true }, { format: 'jpg', role: 'cover' }, { format: 'EPUB' }]);
    const audio = await book(where, [{ format: 'm4b' }]);
    const other = await book(where, [{ format: 'epub' }]);
    expect(await completions.findPlainEpubFileId(ebook.bookId)).toBe(ebook.fileIds[3]);
    expect(await completions.findPlainEpubFileId(audio.bookId)).toBeNull();

    expect(await completions.areLinked(ebook.bookId, audio.bookId)).toBe(false);
    const [group] = await db.insert(schema.bookLinkGroups).values({ leadBookId: ebook.bookId }).returning({ id: schema.bookLinkGroups.id });
    await db.insert(schema.bookLinks).values([
      { bookId: ebook.bookId, groupId: group!.id },
      { bookId: audio.bookId, groupId: group!.id },
    ]);
    expect(await completions.areLinked(ebook.bookId, audio.bookId)).toBe(true);
    expect(await completions.areLinked(other.bookId, audio.bookId)).toBe(false);

    const owner = await user('jobs');
    const [old] = await db
      .insert(schema.readAloudJobs)
      .values({
        bookId: audio.bookId,
        requestedByUserId: owner,
        status: 'failed',
        input: {
          epubFileId: ebook.fileIds[3]!,
          audioFileIds: [audio.fileIds[0]!],
          language: 'en',
          granularity: 'sentence',
          sourceBytes: 1,
          replaceFileId: null,
          sourceHashes: {},
        },
      })
      .returning({ id: schema.readAloudJobs.id, createdAt: schema.readAloudJobs.createdAt });
    expect(await completions.findLatestJob(audio.bookId, old!.createdAt, ebook.fileIds[3]!)).toEqual({ id: old!.id, status: 'failed' });
    expect(await completions.findLatestJob(audio.bookId, new Date(old!.createdAt.getTime() + 1000), ebook.fileIds[3]!)).toBeNull();
    expect(await completions.findLatestJob(audio.bookId, old!.createdAt, ebook.fileIds[3]! + 100_000)).toBeNull();
  });

  /** A requester as the auth service loads one: the rights each step checks travel on it. */
  function requester(id: number, permissions: Permission[]) {
    return { id, isSuperuser: false, active: true, permissions, contentFilters: {} };
  }
  const EVERY_RIGHT = [Permission.BookRequestAccess, Permission.LibraryEditMetadata, Permission.LibraryGenerateReadAloud];

  type Shelved = { bookId: number; fileIds: number[] };

  /** The service as the module builds it, with the pair, build and link steps writing what the real ones write. */
  function completionService(args: {
    owner: number;
    actor: ReturnType<typeof requester>;
    ebook: Shelved;
    audio: Shelved;
    pairs: ReadAloudPairsRepository;
    paired: number[];
    linked: number[];
    now: () => Date;
  }) {
    const { owner, ebook, audio, pairs, paired, linked } = args;
    const made = new BookCompletionService(
      completions,
      { findActingUser: () => Promise.resolve(args.actor) } as never,
      {
        pair: async (audiobookBookId: number, dto: { ebookBookId: number }) => {
          paired.push(audiobookBookId);
          await pairs.update((store) => {
            store.pairs[String(audiobookBookId)] = {
              ebookBookId: dto.ebookBookId,
              ebookFileId: ebook.fileIds[0]!,
              fileHash: 'hash',
              pairedAt: args.now().toISOString(),
              pairedBy: owner,
              source: 'manual',
              language: 'en',
            };
          });
        },
      } as never,
      pairs,
      {
        build: async () => {
          const [job] = await db
            .insert(schema.readAloudJobs)
            .values({
              bookId: audio.bookId,
              requestedByUserId: owner,
              input: {
                epubFileId: ebook.fileIds[0]!,
                audioFileIds: [audio.fileIds[0]!],
                language: 'en',
                granularity: 'sentence',
                sourceBytes: 1,
                replaceFileId: null,
                sourceHashes: {},
              },
            })
            .returning({ id: schema.readAloudJobs.id });
          return { id: job!.id };
        },
        hasReadAlongFrom: () => Promise.resolve(false),
      } as never,
      {
        linkSameWorkAs: (shelfBookId: number, newBookId: number) => {
          linked.push(shelfBookId, newBookId);
          return Promise.resolve('linked');
        },
      } as never,
      { visibleBookTitles: (ids: number[]) => Promise.resolve(new Map(ids.map((bookId) => [bookId, 'Circe']))) } as never,
    );
    made.now = args.now;
    return made;
  }

  it('pairs two shelf books without linking them for a requester who may not link, and says so', async () => {
    const owner = await user('no-link');
    const where = await library();
    const ebook = await book(where, [{ format: 'epub' }]);
    const audio = await book(where, [{ format: 'm4b' }]);
    const pairs = new ReadAloudPairsRepository(db as never);
    const paired: number[] = [];
    const linked: number[] = [];
    const service = completionService({
      owner,
      actor: requester(owner, [Permission.BookRequestAccess, Permission.LibraryGenerateReadAloud]),
      ebook,
      audio,
      pairs,
      paired,
      linked,
      now: () => new Date(),
    });

    const id = await service.start({
      userId: owner,
      title: 'Circe',
      ebook: { requestId: null, bookId: ebook.bookId },
      audiobook: { requestId: null, bookId: audio.bookId },
    });

    expect(linked).toEqual([]);
    expect(paired).toEqual([audio.bookId]);
    expect(await completions.findById(id)).toMatchObject({ state: 'pairing', reason: 'LINK_SKIPPED_NO_PERMISSION' });
    await pairs.update((store) => {
      delete store.pairs[String(audio.bookId)];
    });
  });

  it('carries a complete book from its requests to a ready read-along, across a restart', async () => {
    const owner = await user('complete');
    const where = await library();
    const ebook = await book(where, [{ format: 'epub' }]);
    const audio = await book(where, [{ format: 'm4b' }]);
    const ebookRequest = await request(owner, 'ebook', 'searching');
    const audioRequest = await request(owner, 'audiobook', 'downloading');

    const pairs = new ReadAloudPairsRepository(db as never);
    const paired: number[] = [];
    const linked: number[] = [];
    let clock = new Date();
    const service = () => completionService({ owner, actor: requester(owner, EVERY_RIGHT), ebook, audio, pairs, paired, linked, now: () => clock });
    const state = async () => (await completions.findById(id))!;

    const id = await service().start({
      userId: owner,
      title: 'Circe',
      ebook: { requestId: ebookRequest, bookId: null },
      audiobook: { requestId: audioRequest, bookId: null },
    });
    expect((await state()).state).toBe('waiting');
    expect(
      await service().start({
        userId: owner,
        title: 'Circe',
        ebook: { requestId: ebookRequest, bookId: null },
        audiobook: { requestId: null, bookId: 1 },
      }),
    ).toBe(id);

    await db.update(schema.bookRequests).set({ status: 'available', matchedBookId: ebook.bookId }).where(eq(schema.bookRequests.id, ebookRequest));
    await db.update(schema.bookRequests).set({ status: 'available', matchedBookId: audio.bookId }).where(eq(schema.bookRequests.id, audioRequest));
    await service().advanceAll();
    expect(await state()).toMatchObject({ state: 'linking', ebookBookId: ebook.bookId, audiobookBookId: audio.bookId });

    const [group] = await db.insert(schema.bookLinkGroups).values({ leadBookId: ebook.bookId }).returning({ id: schema.bookLinkGroups.id });
    await db.insert(schema.bookLinks).values([
      { bookId: ebook.bookId, groupId: group!.id },
      { bookId: audio.bookId, groupId: group!.id },
    ]);
    clock = new Date(clock.getTime() + 60_000);
    await service().advanceAll();
    expect(paired).toEqual([audio.bookId]);
    expect((await state()).state).toBe('pairing');

    await service().advanceAll();
    const building = await state();
    expect(building.state).toBe('building');
    expect(building.readAlongJobId).not.toBeNull();

    await db.update(schema.readAloudJobs).set({ status: 'completed' }).where(eq(schema.readAloudJobs.id, building.readAlongJobId!));
    await service().advanceAll();
    expect((await state()).state).toBe('ready');
    const [line] = await service().list(requester(owner, EVERY_RIGHT) as never);
    expect(line).toMatchObject({ id, paired: true, readAlong: 'ready', ebook: { status: 'available', bookId: ebook.bookId } });

    await pairs.update((store) => {
      delete store.pairs[String(audio.bookId)];
    });
  });

  describe('on a book merge', () => {
    async function completion(userId: number, ebookBookId: number | null, audiobookBookId: number | null, state: string) {
      const [row] = await db
        .insert(schema.bookCompletions)
        .values({ userId, title: `Circe ${run}`, ebookBookId, audiobookBookId, state: state as never })
        .returning({ id: schema.bookCompletions.id });
      return row!.id;
    }

    async function bulkItem(userId: number, completionId: number | null, bookId: number) {
      const [batch] = await db
        .insert(schema.bookRequestBulkBatches)
        .values({ userId, action: 'complete' })
        .returning({ id: schema.bookRequestBulkBatches.id });
      const [item] = await db
        .insert(schema.bookRequestBulkItems)
        .values({
          batchId: batch!.id,
          position: 0,
          payload: { key: 'k', title: 'Circe', targetBookId: bookId },
          halves: [{ mediaKind: 'ebook', outcome: 'skipped', reason: 'owned', requestId: null, requestVisible: false, bookId }],
          completionId,
        })
        .returning({ id: schema.bookRequestBulkItems.id });
      return item!.id;
    }

    const merge = (keptId: number, sourceId: number) => db.transaction((tx) => mergeBookCompletionRows(tx as never, keptId, sourceId));
    const rowsOf = (ids: number[]) => db.select().from(schema.bookCompletions).where(inArray(schema.bookCompletions.id, ids));

    it('moves both halves and the bulk items to the kept book, leaving nothing on the merged-away one', async () => {
      const owner = await user('merge-a');
      const where = await library();
      const kept = await book(where, [{ format: 'epub' }]);
      const source = await book(where, [{ format: 'epub' }]);
      const audio = await book(where, [{ format: 'm4b' }]);
      const id = await completion(owner, source.bookId, audio.bookId, 'linking');
      const itemId = await bulkItem(owner, id, source.bookId);

      await merge(kept.bookId, source.bookId);

      const [row] = await rowsOf([id]);
      expect(row).toMatchObject({ ebookBookId: kept.bookId, audiobookBookId: audio.bookId, state: 'linking' });
      const [item] = await db.select().from(schema.bookRequestBulkItems).where(eq(schema.bookRequestBulkItems.id, itemId));
      expect(item!.payload.targetBookId).toBe(kept.bookId);
      expect(item!.halves[0]!.bookId).toBe(kept.bookId);
      const left = await db
        .select({ id: schema.bookCompletions.id })
        .from(schema.bookCompletions)
        .where(or(eq(schema.bookCompletions.ebookBookId, source.bookId), eq(schema.bookCompletions.audiobookBookId, source.bookId)));
      expect(left).toEqual([]);
    });

    it('keeps the more advanced of two rows that now track the same pair, and moves its bulk items over', async () => {
      const owner = await user('merge-b');
      const other = await user('merge-b2');
      const where = await library();
      const kept = await book(where, [{ format: 'epub' }]);
      const source = await book(where, [{ format: 'epub' }]);
      const audio = await book(where, [{ format: 'm4b' }]);
      const behind = await completion(owner, source.bookId, audio.bookId, 'waiting');
      const ahead = await completion(owner, kept.bookId, audio.bookId, 'building');
      const someoneElse = await completion(other, source.bookId, audio.bookId, 'waiting');
      const itemId = await bulkItem(owner, behind, kept.bookId);

      await merge(kept.bookId, source.bookId);

      const rows = await rowsOf([behind, ahead, someoneElse]);
      expect(rows.map((row) => row.id).sort((a, b) => a - b)).toEqual([ahead, someoneElse].sort((a, b) => a - b));
      expect(rows.find((row) => row.id === someoneElse)).toMatchObject({ ebookBookId: kept.bookId, audiobookBookId: audio.bookId });
      const [item] = await db.select().from(schema.bookRequestBulkItems).where(eq(schema.bookRequestBulkItems.id, itemId));
      expect(item!.completionId).toBe(ahead);
    });

    it('asks a person when the ebook and audiobook became one book, or gives way to a row further along', async () => {
      const owner = await user('merge-c');
      const where = await library();
      const kept = await book(where, [{ format: 'm4b' }]);
      const source = await book(where, [{ format: 'epub' }]);
      const alone = await completion(owner, source.bookId, kept.bookId, 'pairing');

      const second = await user('merge-c2');
      const otherEbook = await book(where, [{ format: 'epub' }]);
      const collapsing = await completion(second, source.bookId, kept.bookId, 'waiting');
      const further = await completion(second, otherEbook.bookId, kept.bookId, 'ready');

      await merge(kept.bookId, source.bookId);

      const rows = await rowsOf([alone, collapsing, further]);
      expect(rows.find((row) => row.id === alone)).toMatchObject({
        ebookBookId: kept.bookId,
        audiobookBookId: kept.bookId,
        state: 'attention',
        reason: 'EDITIONS_MERGED',
      });
      expect(rows.some((row) => row.id === collapsing)).toBe(false);
      expect(rows.find((row) => row.id === further)).toMatchObject({ state: 'ready', ebookBookId: otherEbook.bookId });
    });
  });
});
