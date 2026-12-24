/**
 * From a French store's own answer to the database: the pages saved from Apple Books France and nooSFere on
 * 2026-12-11 go through the feeds, the title matcher and the storage a refresh uses, against a real Postgres.
 * Goodreads is not asked: every lookup answers that it knows no such book, which is what keeps a book by title only.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import { and, eq, inArray, notExists } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { APPLE_CHARTS, appleChartPath, appleFeedKey } from '../src/modules/discover/discover-apple.config';
import { fetchAppleChartFeed } from '../src/modules/discover/discover-apple-feeds';
import type { DiscoverFetcher } from '../src/modules/discover/discover-fetcher';
import { DiscoverFrenchRepository } from '../src/modules/discover/discover-french.repository';
import { NOOSFERE_FEED_KEY, NOOSFERE_LIMITS, NOOSFERE_MONTH_PATH, noosfereCacheKey } from '../src/modules/discover/discover-noosfere.config';
import { fetchNoosfereFeed } from '../src/modules/discover/discover-noosfere-feeds';
import { isbnKey, matchKey, TitleMatcher } from '../src/modules/discover/discover-title-matcher';
import { DiscoverRepository } from '../src/modules/discover/discover.repository';
import { parseAppleChart } from '../src/modules/discover/parsers/apple-chart.parser';
import { parseNoosfereBook, parseNoosfereMonth } from '../src/modules/discover/parsers/noosfere.parser';

const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_NIGHT = new Date('2026-12-11T03:30:00Z');
const PRIZE_FEED = 'e2e:store-isbn:prize';
const CHARTS = APPLE_CHARTS.filter((chart) => chart.tab === 'fantasy' || chart.tab === 'horror');
/** A novel with an English ISBN. The saved page calls it a reissue, which leaves it out before its ISBN counts: that word is taken out here. */
const ENGLISH_ISBN_PAGE = '2146646443';
const BOOK_PAGES = ['2146645865', '2146646026', ENGLISH_ISBN_PAGE, '2146646955'];
const PRIZE_BOOK = { title: 'Le problème à trois corps', author: 'Cixin Liu' };

const saved = (name: string, encoding: BufferEncoding = 'utf8') =>
  readFileSync(join(__dirname, '../src/modules/discover/test-fixtures', name), encoding);

function savedPage(path: string): string | null {
  if (path.startsWith('/book/auto_complete')) return '[]';
  const chart = CHARTS.find(({ genreId }) => appleChartPath(genreId) === path);
  if (chart) return saved(`apple-fr-${chart.tab}.json`);
  if (path === NOOSFERE_MONTH_PATH) return saved('noosfere-month.html', 'latin1');
  const book = BOOK_PAGES.find((page) => path.endsWith(`numlivre=${page}`));
  if (!book) return null;
  const html = saved(`noosfere-book-${book}.html`, 'latin1');
  return book === ENGLISH_ISBN_PAGE ? html.replace('Réédition', '') : html;
}

const bookPage = (book: string) => parseNoosfereBook(savedPage(`numlivre=${book}`)!);
const listed = parseNoosfereMonth(saved('noosfere-month.html', 'latin1'));
const cacheKeys = listed.map((book) => noosfereCacheKey(book.numLivre));
const matchKeys = [
  ...CHARTS.flatMap((chart) => parseAppleChart(saved(`apple-fr-${chart.tab}.json`))).map((book) => book.isbn13),
  ...BOOK_PAGES.map((book) => bookPage(book).isbn13),
]
  .flatMap((isbn13) => (isbn13 ? [isbnKey({ isbn13 })] : []))
  .concat(matchKey(PRIZE_BOOK));
/** Each refresh reads a few book pages: this many read every page of the month. */
const NIGHTS = Math.ceil(listed.length / NOOSFERE_LIMITS.bookPagesPerRun);
const ownFeeds = [...CHARTS.map((chart) => appleFeedKey(chart.tab)), NOOSFERE_FEED_KEY, PRIZE_FEED];
const night = (n: number) => new Date(FIRST_NIGHT.getTime() + n * DAY_MS);

describe('ISBNs of French store books (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let repo: DiscoverRepository;
  let french: DiscoverFrenchRepository;
  const fetcher = { page: (path: string) => Promise.resolve(savedPage(path)) } as unknown as DiscoverFetcher;
  const matcherOf = (now: Date) => new TitleMatcher(fetcher, french, () => now.getTime());

  async function refresh(now: Date) {
    const matcher = matcherOf(now);
    for (const chart of CHARTS) await repo.replaceFeed(await fetchAppleChartFeed(fetcher, chart, matcher), now);
    await repo.replaceFeed(await fetchNoosfereFeed(fetcher, french, matcherOf(now), now), now);
  }

  async function storedIsbns(): Promise<Map<string, string | null>> {
    const rows = await db
      .selectDistinct({ id: schema.discoverItems.id, title: schema.discoverItems.title, isbn13: schema.discoverItems.frIsbn13 })
      .from(schema.discoverItems)
      .innerJoin(schema.discoverEntries, eq(schema.discoverEntries.itemId, schema.discoverItems.id))
      .where(and(eq(schema.discoverItems.source, 'title'), inArray(schema.discoverEntries.feedKey, ownFeeds)));
    return new Map(rows.map((row) => [row.title, row.isbn13]));
  }

  async function isbnsOnFeeds(feedKeys: string[]): Promise<(string | null)[]> {
    const rows = await db
      .selectDistinct({ id: schema.discoverItems.id, isbn13: schema.discoverItems.frIsbn13 })
      .from(schema.discoverItems)
      .innerJoin(schema.discoverEntries, eq(schema.discoverEntries.itemId, schema.discoverItems.id))
      .where(inArray(schema.discoverEntries.feedKey, feedKeys));
    return rows.map((row) => row.isbn13);
  }

  /** Only what these feeds stored: a book another feed still lists stays. */
  async function clear() {
    const mine = await db
      .selectDistinct({ id: schema.discoverEntries.itemId })
      .from(schema.discoverEntries)
      .where(inArray(schema.discoverEntries.feedKey, ownFeeds));
    await db.delete(schema.discoverEntries).where(inArray(schema.discoverEntries.feedKey, ownFeeds));
    await db.delete(schema.discoverFeeds).where(inArray(schema.discoverFeeds.feedKey, ownFeeds));
    if (mine.length > 0) {
      const listedElsewhere = db.select().from(schema.discoverEntries).where(eq(schema.discoverEntries.itemId, schema.discoverItems.id));
      const ids = mine.map((row) => row.id);
      await db.delete(schema.discoverItems).where(and(inArray(schema.discoverItems.id, ids), notExists(listedElsewhere)));
    }
    await db.delete(schema.discoverTitleMatches).where(inArray(schema.discoverTitleMatches.key, matchKeys));
    await db.delete(schema.discoverSourceCache).where(inArray(schema.discoverSourceCache.key, cacheKeys));
  }

  beforeAll(async () => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    repo = new DiscoverRepository(db as never);
    french = new DiscoverFrenchRepository(db as never);
    await clear();
    for (let n = 0; n < NIGHTS; n++) await refresh(night(n));
  });

  afterAll(async () => {
    try {
      await clear();
    } finally {
      await pool.end();
    }
  });

  it('stores the ISBN of every French book of the Apple charts, and no book with another ISBN or none', async () => {
    const stored = await storedIsbns();
    expect(stored.get('Les couronnes de glace')).toBe('9791038139145');
    expect(stored.get('Le problème à trois corps')).toBe('9782330071035');
    expect(stored.get('Docteur Sleep')).toBe('9782226299864');
    for (const left of ['Katabasis', 'Plant Lady', 'La Poupée Sanglante', 'Between Two Fires', 'Gobelin']) expect(stored.has(left)).toBe(false);
    const isbns = await isbnsOnFeeds(CHARTS.map((chart) => appleFeedKey(chart.tab)));
    expect(isbns).toHaveLength(31);
    expect(isbns.filter((isbn13) => !/^(9782|97910)\d+$/.test(isbn13 ?? ''))).toEqual([]);
  });

  it('keeps every ISBN through another refresh and a prize that names one of the books without it', async () => {
    const first = await storedIsbns();
    const nextNight = night(NIGHTS);
    await refresh(nextNight);
    const [winner] = await matcherOf(nextNight).resolve([PRIZE_BOOK]);
    await repo.replaceFeed(
      {
        feedKey: PRIZE_FEED,
        shelf: 'award',
        language: 'fr',
        entries: [{ book: winner, tab: 'science-fiction', rank: 1, award: { name: 'Prix', year: 2026, role: 'winner' } }],
      },
      nextNight,
    );
    const second = await storedIsbns();
    expect(first.size).toBeGreaterThanOrEqual(31);
    for (const [title, isbn13] of first) expect([title, second.get(title)]).toEqual([title, isbn13]);
    expect(await isbnsOnFeeds([PRIZE_FEED])).toEqual(['9782330071035']);
  });

  it('stores the French ISBNs of the nooSFere pages, and a book with an English ISBN without one', async () => {
    const original = parseNoosfereBook(saved(`noosfere-book-${ENGLISH_ISBN_PAGE}.html`, 'latin1'));
    expect(original.reissue).toBe(true);
    expect(bookPage(ENGLISH_ISBN_PAGE)).toEqual({ ...original, reissue: false, isbn13: '9781836096313' });
    const stored = await storedIsbns();
    expect(stored.get('La Bataille de Cerimis')).toBe('9782382020708');
    expect(stored.get('Le Dieu des flammes')).toBe('9782387420060');
    expect(stored.has("La Fuite de l'Eisenstein")).toBe(true);
    expect(stored.get("La Fuite de l'Eisenstein")).toBeNull();
  });
});
