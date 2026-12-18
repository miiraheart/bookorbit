/**
 * Goodreads shelves against a real Postgres: the move of the old per-user JSON row into the tables
 * (run twice, as a redeploy would), and the service on its real repository: counts and the NEW badge,
 * sorting, accent-blind search, books by the same author, a book that leaves and returns, the push
 * guard and its confirmation, library copies limited to what the user may see, and two users never seeing each other's rows.
 */
import { randomUUID } from 'crypto';
import { readFile } from 'fs/promises';
import { join } from 'path';

import { eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient } from 'pg';
import type { GoodreadsShelfItem } from '@bookorbit/types';

import type { LibraryScopeService } from '../src/common/library-scope/library-scope.service';
import type { RequestUser } from '../src/common/types/request-user';
import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { GoodreadsItemsRepository } from '../src/modules/goodreads/goodreads-items.repository';
import { GoodreadsRepository } from '../src/modules/goodreads/goodreads.repository';
import { GoodreadsShelvesService } from '../src/modules/goodreads/goodreads-shelves.service';
import { GoodreadsService } from '../src/modules/goodreads/goodreads.service';

type Db = NodePgDatabase<typeof schema>;

const DAY = 24 * 60 * 60 * 1000;
const MOVE_SQL = join(__dirname, '../src/db/migrations/0193_fork_goodreads_move_snapshot.sql');

describe('Goodreads shelves (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let repo: GoodreadsRepository;
  let items: GoodreadsItemsRepository;
  const run = randomUUID().slice(0, 8);
  const userIds: number[] = [];
  const libraryIds: number[] = [];
  let bookIds: number[] = [];
  let hiddenBookId: number;
  let clock = Date.parse('2026-12-01T10:00:00.000Z');

  function pushed(key: string, overrides: Partial<GoodreadsShelfItem> = {}): GoodreadsShelfItem {
    return {
      key,
      goodreadsId: key,
      title: `Book ${key}`,
      authors: ['Ann Author'],
      rating: null,
      isbn13: null,
      coverUrl: null,
      readAt: null,
      shelves: ['to-read'],
      bookIds: [],
      ...overrides,
    };
  }

  async function newUser(name: string): Promise<RequestUser> {
    const [row] = await db
      .insert(schema.users)
      .values({ username: `gr-${name}-${run}`, name, passwordHash: 'x' })
      .returning({ id: schema.users.id });
    userIds.push(row.id);
    return { id: row.id, isSuperuser: false } as RequestUser;
  }

  function serviceFor(visibleLibraries: number[] | null): GoodreadsService {
    const scope = { visibleIdsOrAll: () => Promise.resolve(visibleLibraries) } as unknown as LibraryScopeService;
    const books = { findCardsByIds: () => Promise.resolve([]) };
    // The in-app sync has its own suite (goodreads-sync); here a followed list is only stored, never read from Goodreads.
    const sync = { request: () => Promise.resolve(null), latestRun: () => Promise.resolve(null) };
    const service = new GoodreadsService(repo, items, books as never, scope, sync as never, { afterOwnPush: () => Promise.resolve() } as never);
    service.now = () => clock;
    return service;
  }

  /** The data-move migration, statement by statement, on one connection as the migrator runs it. */
  async function runMove(): Promise<void> {
    const statements = (await readFile(MOVE_SQL, 'utf8')).split('--> statement-breakpoint').map((part) => part.trim());
    const client: PoolClient = await pool.connect();
    try {
      await client.query('begin');
      for (const statement of statements) if (statement) await client.query(statement);
      await client.query('commit');
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
  }

  beforeAll(async () => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    repo = new GoodreadsRepository(db as never);
    items = new GoodreadsItemsRepository(db as never);
    const libs = await db
      .insert(schema.libraries)
      .values([{ name: `gr-${run}` }, { name: `gr-hidden-${run}` }])
      .returning({ id: schema.libraries.id });
    libraryIds.push(...libs.map((lib) => lib.id));
    const folders = await db
      .insert(schema.libraryFolders)
      .values(libs.map((lib) => ({ libraryId: lib.id, path: `/e2e/${run}/${lib.id}` })))
      .returning({ id: schema.libraryFolders.id, libraryId: schema.libraryFolders.libraryId });
    const rows = await db
      .insert(schema.books)
      .values([
        ...Array.from({ length: 3 }, () => ({
          libraryId: folders[0].libraryId,
          libraryFolderId: folders[0].id,
          folderPath: `/e2e/${run}/${randomUUID()}`,
        })),
        { libraryId: folders[1].libraryId, libraryFolderId: folders[1].id, folderPath: `/e2e/${run}/${randomUUID()}` },
      ])
      .returning({ id: schema.books.id });
    bookIds = rows.slice(0, 3).map((row) => row.id);
    hiddenBookId = rows[3].id;
  });

  afterAll(async () => {
    if (userIds.length) {
      await db.delete(schema.userPreferences).where(inArray(schema.userPreferences.userId, userIds));
      await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    }
    if (libraryIds.length) await db.delete(schema.libraries).where(inArray(schema.libraries.id, libraryIds));
    await pool.end();
  });

  it('moves the old JSON row into the tables once, keeping sources, first-seen dates, baselines and copies', async () => {
    const user = await newUser('move');
    await db.insert(schema.userPreferences).values({
      userId: user.id,
      category: 'goodreads-shelves',
      data: {
        lastSyncedAt: '2026-11-20T06:20:00.000Z',
        syncRequestedAt: '2026-11-21T09:00:00.000Z',
        sources: [
          {
            id: 'me',
            kind: 'user',
            ref: '152',
            name: 'My shelves',
            own: true,
            addedAt: '2026-11-01T00:00:00.000Z',
            lastSyncedAt: '2026-11-20T06:20:00.000Z',
            previousSyncedAt: null,
            lastError: null,
            baselineAt: '2026-11-01T00:00:00.000Z',
          },
          {
            id: 'list-9',
            kind: 'list',
            ref: '9',
            name: 'Renamed list',
            nameLocked: true,
            own: false,
            addedAt: '2026-11-05T00:00:00.000Z',
            lastSyncedAt: null,
            previousSyncedAt: null,
            lastError: 'HTTP 503',
          },
        ],
        items: [
          {
            key: 'a',
            goodreadsId: 'a',
            title: 'Alpha',
            authors: ['Ann'],
            rating: 4,
            isbn13: null,
            coverUrl: null,
            readAt: '2024-05-01',
            shelves: ['read', 'read'],
            bookIds: [bookIds[0], 999_999_999],
            source: 'me',
            firstSeenAt: '2026-11-01T00:00:00.000Z',
          },
          {
            key: 'b',
            goodreadsId: null,
            title: 'Beta',
            authors: [],
            rating: 0,
            isbn13: null,
            coverUrl: null,
            readAt: 'not a date',
            shelves: ['to-read'],
            bookIds: [],
            source: 'me',
            firstSeenAt: '2026-11-10T00:00:00.000Z',
          },
          {
            key: 'x',
            goodreadsId: 'x',
            title: 'Listed',
            authors: ['Zed'],
            rating: null,
            isbn13: null,
            coverUrl: null,
            readAt: null,
            shelves: ['list'],
            bookIds: [],
            source: 'list-9',
            firstSeenAt: '2026-11-06T00:00:00.000Z',
          },
        ],
      },
    });
    await runMove();
    await runMove();
    const sources = await db.select().from(schema.goodreadsSources).where(eq(schema.goodreadsSources.userId, user.id));
    expect(sources.map((s) => [s.slug, s.own, s.ref, s.name, s.nameLocked, s.syncEngine, s.readingStateMode])).toEqual(
      expect.arrayContaining([
        ['me', true, '152', 'My shelves', false, 'script', 'on'],
        ['list-9', false, '9', 'Renamed list', true, 'script', 'off'],
      ]),
    );
    const me = sources.find((s) => s.slug === 'me')!;
    expect(me.baselineAt?.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(me.syncRequestedAt?.toISOString()).toBe('2026-11-21T09:00:00.000Z');
    const list = sources.find((s) => s.slug === 'list-9')!;
    expect(list.baselineAt?.toISOString()).toBe('2026-11-06T00:00:00.000Z');
    expect(list.lastErrorMessage).toBe('HTTP 503');

    const rows = await db.select().from(schema.goodreadsItems).where(eq(schema.goodreadsItems.userId, user.id));
    expect(rows).toHaveLength(3);
    const alpha = rows.find((i) => i.itemKey === 'a')!;
    expect(alpha).toMatchObject({ shelves: ['read'], rating: 4, readAt: '2024-05-01', searchText: 'Alpha Ann' });
    expect(alpha.firstSeenAt.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(rows.find((i) => i.itemKey === 'b')).toMatchObject({ rating: null, readAt: null, goodreadsId: null });
    const links = await db
      .select()
      .from(schema.goodreadsItemBooks)
      .where(
        inArray(
          schema.goodreadsItemBooks.itemId,
          rows.map((i) => i.id),
        ),
      );
    expect(links.map((link) => link.bookId)).toEqual([bookIds[0]]);

    const preferences = await db.select().from(schema.userPreferences).where(eq(schema.userPreferences.userId, user.id));
    expect(preferences).toHaveLength(1);
  });

  it('turns a row from before sources existed into her own source', async () => {
    const user = await newUser('legacy');
    await db.insert(schema.userPreferences).values({
      userId: user.id,
      category: 'goodreads-shelves',
      data: { lastSyncedAt: '2026-10-01T00:00:00.000Z', items: [{ key: 'old', title: 'Old', authors: [], shelves: ['read'], bookIds: [] }] },
    });
    await runMove();
    const [own] = await db.select().from(schema.goodreadsSources).where(eq(schema.goodreadsSources.userId, user.id));
    expect(own).toMatchObject({ slug: 'me', own: true, readingStateMode: 'on' });
    expect(own.lastSyncedAt?.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    expect(own.baselineAt?.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    const overview = await serviceFor(null).getOverview(user.id);
    expect(overview.sources[0]).toMatchObject({ id: 'me', total: 1 });
  });

  it('counts shelves, marks only books first seen after the first import as new, and only for a week', async () => {
    const user = await newUser('counts');
    const service = serviceFor(null);
    clock = Date.parse('2026-12-01T10:00:00.000Z');
    await service.replaceSnapshot(user, { items: [pushed('a', { shelves: ['read', 'favourites'] }), pushed('b')] });
    clock += DAY;
    await service.replaceSnapshot(user, {
      items: [pushed('a', { shelves: ['read', 'favourites'] }), pushed('b'), pushed('c', { shelves: ['currently-reading', 'to-read'] })],
    });
    let [own] = (await service.getOverview(user.id)).sources;
    expect(own).toMatchObject({ total: 3, newCount: 1 });
    expect(own?.shelves.map((shelf) => [shelf.name, shelf.count, shelf.newCount])).toEqual([
      ['currently-reading', 1, 1],
      ['to-read', 2, 1],
      ['read', 1, 0],
      ['favourites', 1, 0],
    ]);
    clock += 8 * DAY;
    [own] = (await service.getOverview(user.id)).sources;
    expect(own?.newCount).toBe(0);
  });

  it('keeps the first-seen date of a book that leaves Goodreads and comes back, so it is not new again', async () => {
    const user = await newUser('returns');
    const service = serviceFor(null);
    clock = Date.parse('2026-12-01T10:00:00.000Z');
    await service.replaceSnapshot(user, { items: [pushed('a'), pushed('b')] });
    clock += DAY;
    await service.replaceSnapshot(user, { items: [pushed('a')] });
    expect((await service.listItems(user, { shelf: 'to-read' })).total).toBe(1);
    clock += DAY;
    await service.replaceSnapshot(user, { items: [pushed('a'), pushed('b')] });
    const page = await service.listItems(user, { shelf: 'to-read', sort: 'title' });
    expect(page.items.map((row) => [row.key, row.isNew, row.firstSeenAt])).toEqual([
      ['a', false, '2026-12-01T10:00:00.000Z'],
      ['b', false, '2026-12-01T10:00:00.000Z'],
    ]);
  });

  it('does not take an empty first push as the first import', async () => {
    const user = await newUser('empty-first');
    const service = serviceFor(null);
    clock = Date.parse('2026-12-01T10:00:00.000Z');
    await service.replaceSnapshot(user, { items: [] });
    clock += DAY;
    await service.replaceSnapshot(user, { items: [pushed('a')] });
    expect((await service.getOverview(user.id)).sources[0]?.newCount).toBe(0);
  });

  it('sorts by title and author, newest first by default, and searches without accents', async () => {
    const user = await newUser('sort');
    const service = serviceFor(null);
    clock = Date.parse('2026-12-01T10:00:00.000Z');
    await service.replaceSnapshot(user, { items: [pushed('1', { title: 'Zebra', authors: ['Zoé Émile'] })] });
    clock += DAY;
    await service.replaceSnapshot(user, {
      items: [
        pushed('1', { title: 'Zebra', authors: ['Zoé Émile'] }),
        pushed('2', { title: 'Apple', authors: ['Yann Moix'] }),
        pushed('3', { title: 'Mango', authors: ['Anne Berest'] }),
      ],
    });
    const keys = async (sort?: 'title' | 'author', q?: string) =>
      (await service.listItems(user, { shelf: 'to-read', sort, q })).items.map((row) => row.key);
    expect(await keys()).toEqual(['2', '3', '1']);
    expect(await keys('title')).toEqual(['2', '3', '1']);
    expect(await keys('author')).toEqual(['3', '2', '1']);
    expect(await keys(undefined, 'emile')).toEqual(['1']);
    expect(await keys(undefined, '50%')).toEqual([]);
  });

  it("reads a book with the same source's other books by its author, accents and case aside", async () => {
    const user = await newUser('related');
    const service = serviceFor(null);
    await service.replaceSnapshot(user, {
      items: [
        pushed('a', { title: 'First', authors: ['Leïla Slimani'] }),
        pushed('b', { title: 'Second', authors: ['leila slimani', 'Someone'] }),
        pushed('c', { title: 'Other', authors: ['Other Writer'] }),
      ],
    });
    const detail = await service.getItem(user, 'me', 'a');
    expect(detail.item.key).toBe('a');
    expect(detail.related.map((row) => row.key)).toEqual(['b']);
  });

  it('refuses every push that would empty a large source, keeping its books, until a person confirms the drop', async () => {
    const user = await newUser('guard');
    const service = serviceFor(null);
    const many = Array.from({ length: 30 }, (_, index) => pushed(`k${index}`));
    await service.replaceSnapshot(user, { items: many });
    await expect(service.replaceSnapshot(user, { items: [] })).rejects.toThrow(/parse_suspect/);
    await expect(service.replaceSnapshot(user, { items: [] })).rejects.toThrow(/parse_suspect/);
    expect((await service.getOverview(user.id)).sources[0]).toMatchObject({ total: 30, lastError: 'parse_suspect' });
    await service.replaceSnapshot(user, { items: [], confirmDrop: true });
    expect((await service.getOverview(user.id)).sources[0]).toMatchObject({ total: 0, lastError: null });
  });

  it('keeps only present copies in libraries the user may see, and follows a deleted book', async () => {
    const user = await newUser('copies');
    const service = serviceFor([libraryIds[0]]);
    await service.replaceSnapshot(user, { items: [pushed('a', { bookIds: [bookIds[1], hiddenBookId, 999_999_999] })] });
    const shelves = new GoodreadsShelvesService(items);
    expect(await shelves.bookIdsByGoodreadsIds(user.id, ['a'])).toEqual(new Map([['a', [bookIds[1]]]]));
    await db.delete(schema.books).where(eq(schema.books.id, bookIds[1]));
    expect(await shelves.bookIdsByGoodreadsIds(user.id, ['a'])).toEqual(new Map());
  });

  it("keeps one user's sources and books away from another", async () => {
    const alice = await newUser('alice');
    const bob = await newUser('bob');
    const service = serviceFor(null);
    // A followed member: still pushed by the script (followed lists are read by the app since the in-app sync).
    await service.addSource(alice.id, { url: 'https://www.goodreads.com/user/show/264-someone' });
    await service.replaceSnapshot(alice, { source: 'user-264', items: [pushed('x', { shelves: ['to-read'] })] });
    await service.replaceSnapshot(alice, { items: [pushed('a', { shelves: ['read'], bookIds: [bookIds[2]] })] });
    const bobView = await service.getOverview(bob.id);
    expect(bobView.sources.map((source) => [source.id, source.total])).toEqual([['me', 0]]);
    await expect(service.listItems(bob, { source: 'user-264', shelf: 'to-read' })).rejects.toThrow();
    await expect(service.getItem(bob, 'me', 'a')).rejects.toThrow();
    const shelves = new GoodreadsShelvesService(items);
    expect(await shelves.ownItems(bob.id)).toEqual([]);
    expect((await shelves.ownItems(alice.id)).map((item) => [item.key, item.bookIds])).toEqual([['a', [bookIds[2]]]]);
    expect(await shelves.itemByGoodreadsId(bob.id, 'x')).toBeNull();
    expect((await shelves.itemByGoodreadsId(alice.id, 'x'))?.source).toBe('user-264');
    const removed = await service.removeSource(alice.id, 'user-264');
    expect(removed.sources.map((source) => source.id)).toEqual(['me']);
  });

  it('keeps a renamed source name across syncs, and lets a pending request stand', async () => {
    const user = await newUser('names');
    const service = serviceFor(null);
    await service.addSource(user.id, { url: '42' });
    await service.renameSource(user.id, 'user-42', 'Alice');
    await service.replaceSnapshot(user, { source: 'user-42', sourceName: 'alice_reads', items: [] });
    const overview = await service.getOverview(user.id);
    expect(overview.sources.find((source) => source.id === 'user-42')?.name).toBe('Alice');
    expect(overview.syncRequestedAt).not.toBeNull();
  });
});
