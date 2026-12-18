/**
 * Discover v2 storage against a real Postgres: languages as a set and the request language, genre
 * tabs adding up, nightly chart snapshots (one per night, kept through orphan cleanup, pruned by age),
 * a list's later page added without losing the first, list catalogues per genre, and what Discover
 * keeps per user and per book. The unit tests mock these repositories; these run their SQL.
 */
import { randomUUID } from 'crypto';

import { eq, inArray, like } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { MetadataCandidate } from '@bookorbit/types';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import type { FeedEntry, FeedResult } from '../src/modules/discover/discover-feeds';
import { DiscoverHistoryRepository } from '../src/modules/discover/discover-history.repository';
import { DiscoverListsRepository } from '../src/modules/discover/discover-lists.repository';
import { DiscoverUserRepository } from '../src/modules/discover/discover-user.repository';
import { DiscoverRepository } from '../src/modules/discover/discover.repository';
import type { ParsedBook } from '../src/modules/goodreads-http/parsers/goodreads-page-utils';

type Db = NodePgDatabase<typeof schema>;

describe('Discover v2 storage (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let repo: DiscoverRepository;
  let history: DiscoverHistoryRepository;
  let lists: DiscoverListsRepository;
  let users: DiscoverUserRepository;
  const run = randomUUID().slice(0, 8);
  const key = (name: string) => `e2e:${run}:${name}`;
  const gid = (n: number) => `${run}-${n}`;
  const listId = (n: number) => `${parseInt(run, 16) % 100000}${n}`;
  const userIds: number[] = [];

  function book(n: number): ParsedBook {
    return {
      goodreadsId: gid(n),
      title: `Book ${n}`,
      authors: ['Ann Author'],
      coverUrl: null,
      description: null,
      avgRating: null,
      ratingsCount: null,
      publishedYear: null,
    };
  }

  function entry(n: number, tab: FeedEntry['tab'], rank: number): FeedEntry {
    return { book: book(n), tab, rank, award: null, votes: rank * 10 };
  }

  function feed(name: string, entries: FeedEntry[], extra: Partial<FeedResult> = {}): FeedResult {
    return { feedKey: key(name), shelf: 'chart', language: 'en', entries, ...extra };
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
    history = new DiscoverHistoryRepository(db as never);
    lists = new DiscoverListsRepository(db as never);
    users = new DiscoverUserRepository(db as never);
  });

  afterAll(async () => {
    await db.delete(schema.discoverChartSnapshots).where(like(schema.discoverChartSnapshots.feedKey, `e2e:${run}:%`));
    await db.delete(schema.discoverEntries).where(like(schema.discoverEntries.feedKey, `e2e:${run}:%`));
    await db.delete(schema.discoverFeeds).where(like(schema.discoverFeeds.feedKey, `e2e:${run}:%`));
    await db.delete(schema.discoverItems).where(like(schema.discoverItems.sourceId, `${run}-%`));
    await db.delete(schema.discoverLists).where(like(schema.discoverLists.title, `${run} %`));
    await db.delete(schema.discoverBookDetails).where(like(schema.discoverBookDetails.sourceId, `${run}-%`));
    if (userIds.length) await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    await pool.end();
  });

  it('adds languages up, files France in French without changing the request language, and keeps a French prize French', async () => {
    await repo.replaceFeed(feed('chart-all', [entry(1, 'all', 1), entry(2, 'all', 2)]));
    await repo.replaceFeed(feed('chart-fr', [entry(1, 'all', 1), entry(3, 'all', 2)], { language: null, filterLanguage: 'fr' }));
    expect(await itemRow(1)).toMatchObject({ language: 'en', languages: ['en', 'fr'] });
    expect(await itemRow(3)).toMatchObject({ language: null, languages: ['fr'] });
    await repo.replaceFeed(feed('prize', [entry(1, 'literary-fiction', 1)], { shelf: 'award', language: 'fr' }));
    await repo.replaceFeed(feed('chart-all', [entry(1, 'all', 1)]));
    expect(await itemRow(1)).toMatchObject({ language: 'fr', languages: ['en', 'fr'] });
  });

  it('adds up the genre tabs a book was listed under, never "all"', async () => {
    await repo.replaceFeed(feed('new-fantasy', [entry(4, 'fantasy', 1)], { shelf: 'new' }));
    await repo.replaceFeed(feed('new-romance', [entry(4, 'romance', 1)], { shelf: 'new' }));
    await repo.replaceFeed(feed('chart-all-2', [entry(4, 'all', 1)]));
    expect((await itemRow(4)).genreTabs).toEqual(['fantasy', 'romance']);
  });

  it("keeps one ranking per chart and night, a second pass replacing the night's first", async () => {
    await repo.replaceFeed(feed('weekly', [entry(5, 'fantasy', 1), entry(6, 'fantasy', 2)], { snapshot: true }), new Date(), {
      snapshotDate: '2026-12-09',
    });
    await repo.replaceFeed(feed('weekly', [entry(6, 'fantasy', 1), entry(5, 'fantasy', 2)], { snapshot: true }), new Date(), {
      snapshotDate: '2026-12-10',
    });
    await repo.replaceFeed(feed('weekly', [entry(5, 'fantasy', 1), entry(7, 'fantasy', 2)], { snapshot: true }), new Date(), {
      snapshotDate: '2026-12-10',
    });
    const n = async (num: number) => (await itemRow(num)).id;
    expect(await history.previousNight([key('weekly')], '2026-12-09')).toEqual({ night: '2026-12-09', ids: [await n(5), await n(6)] });
    expect(await history.previousNight([key('weekly')], '2026-12-31')).toEqual({ night: '2026-12-10', ids: [await n(5), await n(7)] });
    expect(await history.previousNight([key('weekly')], '2026-12-01')).toEqual({ night: null, ids: [] });
    const standing = await history.standing([key('weekly')], '2026-12-01', '2026-12-31', 10);
    expect(standing).toEqual({ ids: [await n(5), await n(6), await n(7)], nights: 2, firstNight: '2026-12-09' });
  });

  it('answers a year of nightly charts with a bounded read: the top of the standing and one night', async () => {
    const books = Array.from({ length: 50 }, (_, index) => 1000 + index);
    await repo.replaceFeed(
      feed(
        'year',
        books.map((num, index) => entry(num, 'fantasy', index + 1)),
      ),
    );
    const ids = (
      await db
        .select({ id: schema.discoverItems.id, sourceId: schema.discoverItems.sourceId })
        .from(schema.discoverItems)
        .where(inArray(schema.discoverItems.sourceId, books.map(gid)))
    )
      .sort((x, y) => x.sourceId.localeCompare(y.sourceId))
      .map((row) => row.id);
    const day = (offset: number) => new Date(Date.UTC(2026, 11, 10) - offset * 86_400_000).toISOString().slice(0, 10);
    const rows = Array.from({ length: 365 }, (_, night) =>
      ids.map((itemId, index) => ({ feedKey: key('year'), chartDate: day(night), itemId, rank: ((index + night) % 50) + 1 })),
    ).flat();
    for (let start = 0; start < rows.length; start += 5000) await db.insert(schema.discoverChartSnapshots).values(rows.slice(start, start + 5000));
    expect(rows).toHaveLength(18_250);
    const year = await history.standing([key('year')], day(364), day(0), 20);
    expect(year.ids).toHaveLength(20);
    expect(year.nights).toBe(365);
    expect(year.firstNight).toBe(day(364));
    const night = await history.previousNight([key('year')], day(7));
    expect(night.night).toBe(day(7));
    expect(night.ids).toHaveLength(50);
    const answers = await history.load(
      [
        { kind: 'previous', feedKeys: [key('year')], onOrBefore: day(30) },
        { kind: 'standing', feedKeys: [key('year')], from: day(29), to: day(0) },
      ],
      100,
    );
    expect([...answers.previous.values(), ...answers.standings.values()].reduce((sum, answer) => sum + answer.ids.length, 0)).toBeLessThanOrEqual(
      100,
    );
  });

  it('keeps a book only the chart history still ranks, until that night is pruned', async () => {
    await repo.replaceFeed(feed('weekly', [entry(5, 'fantasy', 1)], { snapshot: true }), new Date(), { snapshotDate: '2026-12-11' });
    await repo.deleteOrphanItems();
    expect(await itemRow(6)).toBeDefined();
    await history.prune('2026-12-10');
    await repo.deleteOrphanItems();
    expect(await itemRow(6)).toBeUndefined();
    expect(await itemRow(7)).toBeDefined();
  });

  it("adds a list's later page without losing the first, and a fresh first page starts over", async () => {
    const page = (from: number, count: number) => Array.from({ length: count }, (_, index) => entry(100 + from + index, 'all', from + index));
    await repo.replaceFeed(feed('list', page(1, 3), { shelf: 'list' }));
    await repo.replaceFeed(feed('list', page(101, 2), { shelf: 'list' }), new Date(), { fromRank: 101 });
    expect((await repo.entries({ feedKeys: [key('list')] })).map((row) => row.rank)).toEqual([1, 2, 3, 101, 102]);
    const [feedRow] = await db
      .select()
      .from(schema.discoverFeeds)
      .where(eq(schema.discoverFeeds.feedKey, key('list')));
    expect(feedRow.itemCount).toBe(3);
    await repo.replaceFeed(feed('list', page(1, 2), { shelf: 'list' }));
    expect((await repo.entries({ feedKeys: [key('list')] })).map((row) => row.rank)).toEqual([1, 2]);
  });

  it('keeps each genre catalogue apart: a list in two genres has both places, and leaves a genre that no longer shows it', async () => {
    const card = (n: number) => ({
      id: listId(n),
      path: `/list/show/${listId(n)}.L`,
      title: `${run} list ${n}`,
      bookCount: 10 * n,
      voters: n,
      covers: [`https://c/${n}.jpg`],
    });
    await lists.replaceCatalogue('fantasy', [card(1), card(2)]);
    await lists.replaceCatalogue('romance', [card(2)]);
    await lists.replaceCatalogue('fantasy', [card(1)]);
    const mine = (await lists.all()).filter((list) => list.title.startsWith(`${run} `)).sort((a, b) => a.id.localeCompare(b.id));
    expect(mine.map((list) => [list.title, list.tagRanks])).toEqual([
      [`${run} list 1`, { fantasy: 1 }],
      [`${run} list 2`, { romance: 1 }],
    ]);
    await lists.markFetched(listId(1), 2, true, { title: `${run} list one`, bookCount: 300, voters: null });
    expect(await lists.find(listId(1))).toMatchObject({ pages: 2, hasMore: true, title: `${run} list one`, bookCount: 300, voters: 1 });
  });

  it('keeps shelf choices per user, and book details per book', async () => {
    const [user] = await db
      .insert(schema.users)
      .values({ username: `disc2-${run}`, name: 'Discover', passwordHash: 'x' })
      .returning({ id: schema.users.id });
    userIds.push(user.id);
    expect(await users.preferences(user.id)).toBeNull();
    await users.editPreferences(user.id, () => ({ order: ['for-you'], hidden: [] }));
    const seen: unknown[] = [];
    await users.editPreferences(user.id, (stored) => {
      seen.push(stored);
      return { ...stored, order: ['top-week'], hidden: ['france'] };
    });
    expect(seen).toEqual([{ order: ['for-you'], hidden: [] }]);
    expect(await users.preferences(user.id)).toEqual({ order: ['top-week'], hidden: ['france'] });
    const candidate = { provider: 'goodreads', providerId: gid(1), title: 'Book 1', pageCount: 300 } as MetadataCandidate;
    await users.saveBookDetail(gid(1), candidate, new Date('2026-12-01T00:00:00Z'));
    await users.saveBookDetail(gid(1), { ...candidate, pageCount: 310 }, new Date('2026-12-02T00:00:00Z'));
    expect(await users.bookDetail(gid(1))).toEqual({ candidate: { ...candidate, pageCount: 310 }, fetchedAt: new Date('2026-12-02T00:00:00Z') });
    expect(await users.bookDetail(gid(999))).toBeNull();
  });
});
