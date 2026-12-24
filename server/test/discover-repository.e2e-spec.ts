/**
 * Discover storage against a real Postgres: one item row per Goodreads book across feeds, the
 * upsert that keeps what another feed stored, replacing a feed's entries in one go, a failed feed
 * keeping its rows, orphan cleanup, the tab and appearance reads, and the genre read behind the
 * tab order. The unit tests mock the repository; these run its SQL.
 */
import { randomUUID } from 'crypto';

import { eq, inArray, like } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import type { FeedEntry, FeedResult } from '../src/modules/discover/discover-feeds';
import { DiscoverUserRepository } from '../src/modules/discover/discover-user.repository';
import { DiscoverRepository } from '../src/modules/discover/discover.repository';
import type { ParsedBook } from '../src/modules/discover/parsers/goodreads-page-utils';

type Db = NodePgDatabase<typeof schema>;

describe('Discover queries (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let repo: DiscoverRepository;
  const run = randomUUID().slice(0, 8);
  const key = (name: string) => `e2e:${run}:${name}`;
  const gid = (n: number) => `${run}-${n}`;
  const libraryIds: number[] = [];
  const userIds: number[] = [];

  function book(n: number, overrides: Partial<ParsedBook> = {}): ParsedBook {
    return {
      goodreadsId: gid(n),
      title: `Book ${n}`,
      authors: ['Ann Author'],
      coverUrl: `https://img/${n}.jpg`,
      description: null,
      avgRating: null,
      ratingsCount: null,
      publishedYear: null,
      ...overrides,
    };
  }

  function feed(name: string, entries: FeedEntry[], extra: Partial<FeedResult> = {}): FeedResult {
    return { feedKey: key(name), shelf: 'trending', language: 'en', entries, ...extra };
  }

  async function itemRow(n: number) {
    const [row] = await db
      .select()
      .from(schema.discoverItems)
      .where(eq(schema.discoverItems.sourceId, gid(n)));
    return row;
  }

  beforeAll(() => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    repo = new DiscoverRepository(db as never);
  });

  afterAll(async () => {
    await db.delete(schema.discoverEntries).where(like(schema.discoverEntries.feedKey, `e2e:${run}:%`));
    await db.delete(schema.discoverFeeds).where(like(schema.discoverFeeds.feedKey, `e2e:${run}:%`));
    await db.delete(schema.discoverItems).where(like(schema.discoverItems.sourceId, `${run}-%`));
    if (userIds.length) await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    if (libraryIds.length) await db.delete(schema.libraries).where(inArray(schema.libraries.id, libraryIds));
    await pool.end();
  });

  it('stores one item per book across feeds, keeping what one feed knows and another does not', async () => {
    await repo.replaceFeed(
      feed('trending', [
        { book: book(1, { description: 'A blurb', avgRating: 4.2, ratingsCount: 900, publishedYear: 2025 }), tab: 'fantasy', rank: 1, award: null },
        { book: book(2), tab: 'fantasy', rank: 2, award: null },
      ]),
    );
    await repo.replaceFeed(
      feed(
        'prize',
        [
          { book: book(1, { coverUrl: null, authors: [] }), tab: 'fantasy', rank: 1, award: { name: 'Hugo Award', year: 2026, role: 'winner' } },
          {
            book: book(1, { coverUrl: null, authors: [] }),
            tab: 'science-fiction',
            rank: 1,
            award: { name: 'Hugo Award', year: 2026, role: 'winner' },
          },
        ],
        { shelf: 'award' },
      ),
    );
    const rows = await db
      .select()
      .from(schema.discoverItems)
      .where(like(schema.discoverItems.sourceId, `${run}-%`));
    expect(rows).toHaveLength(2);
    expect(await itemRow(1)).toMatchObject({
      description: 'A blurb',
      avgRating: expect.closeTo(4.2, 5),
      ratingsCount: 900,
      publishedYear: 2025,
      coverUrl: 'https://img/1.jpg',
      authors: ['Ann Author'],
      language: 'en',
      languages: ['en'],
      genreTabs: ['fantasy', 'science-fiction'],
    });
    const prize = await db
      .select()
      .from(schema.discoverEntries)
      .where(eq(schema.discoverEntries.feedKey, key('prize')));
    expect(prize.map((entry) => entry.tab).sort()).toEqual(['fantasy', 'science-fiction']);
    expect(prize[0]).toMatchObject({ shelf: 'award', awardName: 'Hugo Award', awardYear: 2026, awardRole: 'winner' });
  });

  it('keeps a French prize language when an English feed lists the same edition', async () => {
    await repo.replaceFeed(
      feed('goncourt', [{ book: book(3), tab: 'literary-fiction', rank: 1, award: { name: 'Prix Goncourt', year: 2026, role: 'winner' } }], {
        shelf: 'award',
        language: 'fr',
      }),
    );
    await repo.replaceFeed(feed('trending-fr', [{ book: book(3), tab: 'literary-fiction', rank: 4, award: null }]));
    expect((await itemRow(3)).language).toBe('fr');
  });

  it('replaces a feed whole, and drops books no feed lists any more', async () => {
    await repo.replaceFeed(feed('replace', [{ book: book(4), tab: 'horror', rank: 1, award: null }]));
    await repo.replaceFeed(feed('replace', [{ book: book(5), tab: 'horror', rank: 1, award: null }]));
    const entries = await repo.entries({ tabs: ['horror'] });
    expect(entries.filter((entry) => entry.feedKey === key('replace')).map((entry) => entry.item.goodreadsId)).toEqual([gid(5)]);
    expect(await repo.deleteOrphanItems()).toBeGreaterThanOrEqual(1);
    expect(await itemRow(4)).toBeUndefined();
    expect(await itemRow(5)).toBeDefined();
    const covers = await repo.coverUrls();
    expect(covers).toContain('https://img/5.jpg');
    expect(covers).not.toContain('https://img/4.jpg');
    expect(await repo.knowsCover('https://img/5.jpg')).toBe(true);
    expect(await repo.knowsCover('https://img/4.jpg')).toBe(false);
  });

  it('keeps the ISBN a store lists a title-only book under now, and never clears it for a listing without one', async () => {
    const titleBook = (isbn13: string | null) => book(60, { goodreadsId: `${run}-t60`, source: 'title', isbn13 });
    await repo.replaceFeed(feed('isbn', [{ book: titleBook('9782000000001'), tab: 'romance', rank: 1, award: null }]));
    await repo.replaceFeed(feed('isbn', [{ book: titleBook('9782000000002'), tab: 'romance', rank: 1, award: null }]));
    await repo.replaceFeed(feed('isbn', [{ book: titleBook(null), tab: 'romance', rank: 1, award: null }]));
    const [row] = await db
      .select()
      .from(schema.discoverItems)
      .where(eq(schema.discoverItems.sourceId, `${run}-t60`));
    expect(row?.frIsbn13).toBe('9782000000002');
  });

  it('keeps a failed feed rows and its last success, and records the error', async () => {
    await repo.replaceFeed(feed('flaky', [{ book: book(6), tab: 'romance', rank: 1, award: null }]));
    const [before] = await db
      .select()
      .from(schema.discoverFeeds)
      .where(eq(schema.discoverFeeds.feedKey, key('flaky')));
    await repo.markFeedFailed(key('flaky'), 'HTTP 503 on /genres/most_read/romance');
    const [after] = await db
      .select()
      .from(schema.discoverFeeds)
      .where(eq(schema.discoverFeeds.feedKey, key('flaky')));
    expect(after).toMatchObject({ lastError: 'HTTP 503 on /genres/most_read/romance', itemCount: 1, lastSuccessAt: before.lastSuccessAt });
    expect((await repo.entries({ tabs: ['romance'] })).some((entry) => entry.feedKey === key('flaky'))).toBe(true);
    await repo.markFeedFailed(key('never'), 'bot challenge');
    const feeds = await repo.listFeeds();
    expect(feeds.find((row) => row.feedKey === key('never'))).toMatchObject({ lastSuccessAt: null, itemCount: 0, lastError: 'bot challenge' });
  });

  it('reads a tab, every tab, and every appearance of a book', async () => {
    const fantasy = (await repo.entries({ tabs: ['fantasy'] })).filter((entry) => entry.feedKey.startsWith(`e2e:${run}:`));
    expect(fantasy.map((entry) => [entry.feedKey, entry.item.goodreadsId, entry.rank])).toEqual([
      [key('prize'), gid(1), 1],
      [key('trending'), gid(1), 1],
      [key('trending'), gid(2), 2],
    ]);
    const all = (await repo.entries({})).filter((entry) => entry.feedKey.startsWith(`e2e:${run}:`));
    expect(new Set(all.map((entry) => entry.tab))).toEqual(new Set(['fantasy', 'science-fiction', 'literary-fiction', 'horror', 'romance']));
    const item = (await itemRow(1)).id;
    const appearances = await repo.entriesOfItems([item]);
    expect(appearances.map((entry) => `${entry.feedKey}|${entry.tab}`).sort()).toEqual(
      [`${key('prize')}|fantasy`, `${key('prize')}|science-fiction`, `${key('trending')}|fantasy`].sort(),
    );
    expect(appearances[0].item.firstSeenAt).toBeInstanceOf(Date);
  });

  it('deletes whole feeds with their entries', async () => {
    await repo.deleteFeeds([key('prize')]);
    expect(
      await db
        .select()
        .from(schema.discoverEntries)
        .where(eq(schema.discoverEntries.feedKey, key('prize'))),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(schema.discoverFeeds)
        .where(eq(schema.discoverFeeds.feedKey, key('prize'))),
    ).toEqual([]);
  });

  it('reads the genres of books read or being read, plus the extra ones, and nothing else', async () => {
    const [lib] = await db
      .insert(schema.libraries)
      .values({ name: `disc-${run}` })
      .returning({ id: schema.libraries.id });
    libraryIds.push(lib.id);
    const [folder] = await db
      .insert(schema.libraryFolders)
      .values({ libraryId: lib.id, path: `/e2e/${run}/disc` })
      .returning({ id: schema.libraryFolders.id });
    const bookIds = (
      await db
        .insert(schema.books)
        .values(Array.from({ length: 4 }, () => ({ libraryId: lib.id, libraryFolderId: folder.id, folderPath: `/e2e/${run}/${randomUUID()}` })))
        .returning({ id: schema.books.id })
    ).map((row) => row.id);
    const [user] = await db
      .insert(schema.users)
      .values({ username: `disc-${run}`, name: 'Discover', passwordHash: 'x' })
      .returning({ id: schema.users.id });
    userIds.push(user.id);
    const [fantasy, thriller] = await db
      .insert(schema.genres)
      .values([{ name: `Fantasy ${run}` }, { name: `Thriller ${run}` }])
      .returning({ id: schema.genres.id });
    await db.insert(schema.bookGenres).values([
      { bookId: bookIds[0], genreId: fantasy.id },
      { bookId: bookIds[1], genreId: thriller.id },
      { bookId: bookIds[2], genreId: fantasy.id },
      { bookId: bookIds[3], genreId: thriller.id },
    ]);
    await db.insert(schema.userBookStatus).values([
      { userId: user.id, bookId: bookIds[0], status: 'read' },
      { userId: user.id, bookId: bookIds[1], status: 'reading' },
      { userId: user.id, bookId: bookIds[3], status: 'want_to_read' },
    ]);
    const users = new DiscoverUserRepository(db as never);
    const rows = await users.readGenres(user.id, [bookIds[2]]);
    expect(rows.map((row) => row.bookId).sort((a, b) => a - b)).toEqual([bookIds[0], bookIds[1], bookIds[2]]);
    expect(rows.find((row) => row.bookId === bookIds[1])?.genre).toBe(`Thriller ${run}`);
    expect((await users.readGenres(user.id, [])).map((row) => row.bookId).sort((a, b) => a - b)).toEqual([bookIds[0], bookIds[1]]);
    await db.delete(schema.genres).where(inArray(schema.genres.id, [fantasy.id, thriller.id]));
  });

  it('stores an announced release date and publisher, a later announcement moving the date and a feed without one keeping it', async () => {
    await repo.replaceFeed(
      feed(
        'bn:soon',
        [{ book: book(31, { releaseDate: '2027-01-07', publisher: 'Éditions Gallimard' }), tab: 'literary-fiction', rank: 1, award: null }],
        {
          shelf: 'soon',
          language: 'fr',
          minBooks: 0,
        },
      ),
    );
    expect(await itemRow(31)).toMatchObject({ releaseDate: '2027-01-07', publisher: 'Éditions Gallimard' });
    await repo.replaceFeed(
      feed('gb:soon', [{ book: book(31, { releaseDate: '2027-01-14', publisher: null }), tab: 'literary-fiction', rank: 1, award: null }], {
        shelf: 'soon',
        language: 'fr',
        minBooks: 0,
      }),
    );
    expect(await itemRow(31)).toMatchObject({ releaseDate: '2027-01-14', publisher: 'Éditions Gallimard' });
    await repo.replaceFeed(feed('trending-31', [{ book: book(31), tab: 'literary-fiction', rank: 1, award: null }]));
    expect(await itemRow(31)).toMatchObject({ releaseDate: '2027-01-14', publisher: 'Éditions Gallimard' });
  });

  it('reads the release date, kept to the month when that is all the source gave, and the publisher back with the entries', async () => {
    await repo.replaceFeed(
      feed('bn:month', [{ book: book(32, { releaseDate: '2027-03', publisher: 'Bragelonne' }), tab: 'fantasy', rank: 1, award: null }], {
        shelf: 'soon',
        language: 'fr',
        minBooks: 0,
      }),
    );
    const [entry] = await repo.entries({ feedKeys: [key('bn:month')] });
    expect(entry).toMatchObject({ shelf: 'soon', tab: 'fantasy', item: { releaseDate: '2027-03', publisher: 'Bragelonne' } });
  });
});
