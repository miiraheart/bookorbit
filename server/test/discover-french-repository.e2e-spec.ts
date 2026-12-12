/**
 * Discover v3 French storage against a real Postgres: winners matched by title (kept, then updated),
 * winners known by title only stored beside Goodreads books, and the French edition of a book looked
 * for, saved and dated. The unit tests fake this store; these run its SQL.
 */
import { randomUUID } from 'crypto';

import { and, eq, like, or } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import type { FeedEntry, FeedResult } from '../src/modules/discover/discover-feeds';
import { DiscoverFrenchRepository } from '../src/modules/discover/discover-french.repository';
import { DISCOVER_SOURCE_TITLE, DiscoverRepository } from '../src/modules/discover/discover.repository';
import type { ParsedBook } from '../src/modules/discover/parsers/goodreads-page-utils';

type Db = NodePgDatabase<typeof schema>;

const DAY = 24 * 60 * 60 * 1000;

describe('Discover v3 French storage (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let repo: DiscoverRepository;
  let french: DiscoverFrenchRepository;
  const run = randomUUID().slice(0, 8);
  const key = (name: string) => `e2e:${run}:${name}`;
  const gid = (n: number) => `${run}-${n}`;
  const titleId = (n: number) => `t:${run}${n}`;

  function book(id: string, extra: Partial<ParsedBook> = {}): ParsedBook {
    return {
      goodreadsId: id,
      title: `Livre ${id}`,
      authors: ['Anne Autrice'],
      coverUrl: null,
      description: null,
      avgRating: null,
      ratingsCount: null,
      publishedYear: null,
      ...extra,
    };
  }

  function feed(name: string, books: ParsedBook[]): FeedResult {
    const entries: FeedEntry[] = books.map((b, index) => ({ book: b, tab: 'fantasy', rank: index + 1, award: null, votes: null }));
    return { feedKey: key(name), shelf: 'award', language: 'fr', entries };
  }

  async function itemRow(source: string, sourceId: string) {
    const [row] = await db
      .select()
      .from(schema.discoverItems)
      .where(and(eq(schema.discoverItems.source, source), eq(schema.discoverItems.sourceId, sourceId)));
    return row;
  }

  beforeAll(() => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    repo = new DiscoverRepository(db as never);
    french = new DiscoverFrenchRepository(db as never);
  });

  afterAll(async () => {
    await db.delete(schema.discoverEntries).where(like(schema.discoverEntries.feedKey, `e2e:${run}:%`));
    await db.delete(schema.discoverFeeds).where(like(schema.discoverFeeds.feedKey, `e2e:${run}:%`));
    await db
      .delete(schema.discoverItems)
      .where(or(like(schema.discoverItems.sourceId, `${run}-%`), like(schema.discoverItems.sourceId, `t:${run}%`)));
    await db.delete(schema.discoverTitleMatches).where(like(schema.discoverTitleMatches.key, `t:${run}%`));
    await pool.end();
  });

  it('keeps a title match and a miss, and updates a miss once the book is found', async () => {
    const hit = `t:${run}festin|tassy`;
    const miss = `t:${run}printemps|cerutti`;
    const then = new Date('2026-11-01T03:00:00Z');
    await french.saveMatch(hit, '223329896', then);
    await french.saveMatch(miss, null, then);
    expect(await french.matches([hit, miss, `t:${run}none`])).toEqual(
      new Map([
        [hit, { goodreadsId: '223329896', checkedAt: then, workId: null }],
        [miss, { goodreadsId: null, checkedAt: then, workId: null }],
      ]),
    );
    const later = new Date('2026-12-11T03:00:00Z');
    await french.saveMatch(miss, '999', later, '4242');
    expect((await french.matches([miss])).get(miss)).toEqual({ goodreadsId: '999', checkedAt: later, workId: '4242' });
    expect(await french.matches([])).toEqual(new Map());
  });

  it('stores a winner known by title only beside Goodreads books, under its own source', async () => {
    await repo.replaceFeed(feed('wiki', [book(gid(1)), book(titleId(1), { source: DISCOVER_SOURCE_TITLE, title: 'Un printemps de sang' })]));
    expect(await itemRow('goodreads', gid(1))).toMatchObject({ languages: ['fr'] });
    expect(await itemRow(DISCOVER_SOURCE_TITLE, titleId(1))).toMatchObject({ title: 'Un printemps de sang', languages: ['fr'] });
  });

  it("keeps a store's ISBN on a book it lists with no Goodreads match, and finds that book by its key", async () => {
    await repo.replaceFeed(feed('apple', [book(titleId(5), { source: DISCOVER_SOURCE_TITLE, title: 'Morsures', isbn13: '9782226517692' })]));
    await repo.replaceFeed(feed('apple2', [book(titleId(5), { source: DISCOVER_SOURCE_TITLE, title: 'Morsures', isbn13: null })]));
    expect(await repo.titleItem(titleId(5))).toMatchObject({ title: 'Morsures', frIsbn13: '9782226517692', source: DISCOVER_SOURCE_TITLE });
    expect(await repo.titleItem(gid(1))).toBeNull();
  });

  it('looks for the French edition of French Goodreads books not checked lately, and saves what it finds with a date', async () => {
    await repo.replaceFeed(feed('prize', [book(gid(2)), book(gid(3)), book(titleId(2), { source: DISCOVER_SOURCE_TITLE })]));
    const now = new Date();
    const wanted = await french.needingFrench(new Date(now.getTime() - 30 * DAY), 10_000);
    expect(wanted).toEqual(expect.arrayContaining([gid(2), gid(3)]));
    expect(wanted).not.toContain(titleId(2));

    await french.saveFrench(
      [gid(2), gid(3)],
      [{ goodreadsId: gid(2), title: 'Livre en français', coverUrl: 'https://i.gr-assets.com/fr.jpg', isbn13: '9782070000000' }],
      now,
    );
    expect(await itemRow('goodreads', gid(2))).toMatchObject({
      frTitle: 'Livre en français',
      frCoverUrl: 'https://i.gr-assets.com/fr.jpg',
      frIsbn13: '9782070000000',
      frCheckedAt: now,
    });
    expect(await itemRow('goodreads', gid(3))).toMatchObject({ frTitle: null, frCheckedAt: now });

    const after = await french.needingFrench(new Date(now.getTime() - 30 * DAY), 10_000);
    expect(after).not.toContain(gid(2));
    expect(after).not.toContain(gid(3));
    expect(await french.needingFrench(new Date(now.getTime() + DAY), 10_000)).toEqual(expect.arrayContaining([gid(2), gid(3)]));
    await french.saveFrench([], [], now);
  });

  it('keeps what a source said about one of its books, and replaces it when read again', async () => {
    const key = `noosfere:${run}`;
    const now = new Date();
    await french.saveSource(key, { isbn13: '9782382020708', reissue: false, tags: ['fantasy'] }, now);
    expect(await french.sources([key, `noosfere:${run}x`])).toEqual(new Map([[key, { isbn13: '9782382020708', reissue: false, tags: ['fantasy'] }]]));
    await french.saveSource(key, { isbn13: null, reissue: true, tags: [] }, now);
    expect((await french.sources([key])).get(key)).toEqual({ isbn13: null, reissue: true, tags: [] });
    await db.delete(schema.discoverSourceCache).where(like(schema.discoverSourceCache.key, `noosfere:${run}%`));
  });

  it('keeps the title and cover of the highest-priority source that listed a book, whatever order the feeds come in', async () => {
    const order = ['apple-fr', 'goodreads-charts'];
    const id = gid(9);
    const write = (name: string, source: string, title: string, coverUrl: string | null, sourceOrder = order) =>
      repo.replaceFeed(feed(name, [book(id, { title, coverUrl })]), new Date(), { titleSource: source, sourceOrder });
    await write('gr', 'goodreads-charts', 'The English Title', 'https://i.gr-assets.com/en.jpg');
    expect(await itemRow('goodreads', id)).toMatchObject({ title: 'The English Title', titleSource: 'goodreads-charts' });
    await write('ap', 'apple-fr', 'Le titre français', 'https://is1-ssl.mzstatic.com/fr.jpg');
    expect(await itemRow('goodreads', id)).toMatchObject({
      title: 'Le titre français',
      coverUrl: 'https://is1-ssl.mzstatic.com/fr.jpg',
      titleSource: 'apple-fr',
    });
    await write('gr', 'goodreads-charts', 'The English Title', 'https://i.gr-assets.com/en.jpg');
    expect(await itemRow('goodreads', id)).toMatchObject({ title: 'Le titre français', coverUrl: 'https://is1-ssl.mzstatic.com/fr.jpg' });
    await write('gr', 'goodreads-charts', 'The English Title', 'https://i.gr-assets.com/en.jpg', ['goodreads-charts', 'apple-fr']);
    expect(await itemRow('goodreads', id)).toMatchObject({ title: 'The English Title', titleSource: 'goodreads-charts' });
  });
});
