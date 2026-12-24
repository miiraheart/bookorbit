import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gte, inArray, notExists, or, sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DISCOVER_GENRE_TABS, type DiscoverAwardRole, type DiscoverGenreTab, type DiscoverLanguage, type DiscoverShelf } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { discoverChartSnapshots, discoverEntries, discoverFeeds, discoverItems } from '../../db/schema';
import type { FeedResult } from './discover-feeds';

type Db = NodePgDatabase<typeof schema>;

/** Every Discover item comes from Goodreads in this release. */
export const DISCOVER_SOURCE_GOODREADS = 'goodreads';
/** A prize winner no Goodreads book was matched to: kept by its title and author. */
export const DISCOVER_SOURCE_TITLE = 'title';

export interface StoredDiscoverItem {
  id: number;
  goodreadsId: string;
  title: string;
  authors: string[];
  coverUrl: string | null;
  description: string | null;
  avgRating: number | null;
  ratingsCount: number | null;
  publishedYear: number | null;
  language: DiscoverLanguage | null;
  languages: DiscoverLanguage[];
  genreTabs: DiscoverGenreTab[];
  /** `goodreads`, or `title` for a winner known by title and author only. */
  source: string;
  frTitle: string | null;
  frCoverUrl: string | null;
  frIsbn13: string | null;
  /** The listed edition's language as its Goodreads page names it, once checked (French prize winners). */
  editionLanguage: string | null;
  /** The announced day (`YYYY-MM-DD`) or month (`YYYY-MM`), from a publisher source. */
  releaseDate: string | null;
  publisher: string | null;
  firstSeenAt: Date;
}

export interface StoredDiscoverEntry {
  feedKey: string;
  shelf: DiscoverShelf;
  tab: string;
  rank: number;
  awardName: string | null;
  awardYear: number | null;
  awardRole: DiscoverAwardRole | null;
  votes: number | null;
  item: StoredDiscoverItem;
}

export interface ReplaceFeedOptions {
  /** The local date of tonight's chart; set on a snapshot feed to keep its ranking. */
  snapshotDate?: string;
  /** Replace only the entries from this place on, as when a list's later page is added. */
  fromRank?: number;
  /** The source of this feed and every source in priority order: a book keeps the title and cover of the highest one that listed it. */
  titleSource?: string;
  sourceOrder?: readonly string[];
}

export interface EntryFilter {
  tabs?: readonly string[];
  feedKeys?: readonly string[];
  shelves?: readonly DiscoverShelf[];
}

const GENRE_TAB_SET = new Set<string>(DISCOVER_GENRE_TABS);

/** Union of two jsonb string arrays, sorted, each value once. */
function jsonbUnion(stored: SQL, incoming: SQL): SQL {
  return sql`(select coalesce(jsonb_agg(distinct t.v order by t.v), '[]'::jsonb) from jsonb_array_elements_text(${stored} || ${incoming}) as t(v))`;
}

export type StoredDiscoverFeed = typeof discoverFeeds.$inferSelect;

const entryColumns = {
  feedKey: discoverEntries.feedKey,
  shelf: discoverEntries.shelf,
  tab: discoverEntries.tab,
  rank: discoverEntries.rank,
  awardName: discoverEntries.awardName,
  awardYear: discoverEntries.awardYear,
  awardRole: discoverEntries.awardRole,
  votes: discoverEntries.votes,
  item: {
    id: discoverItems.id,
    goodreadsId: discoverItems.sourceId,
    title: discoverItems.title,
    authors: discoverItems.authors,
    coverUrl: discoverItems.coverUrl,
    description: discoverItems.description,
    avgRating: discoverItems.avgRating,
    ratingsCount: discoverItems.ratingsCount,
    publishedYear: discoverItems.publishedYear,
    language: sql<DiscoverLanguage | null>`${discoverItems.language}`,
    languages: discoverItems.languages,
    genreTabs: discoverItems.genreTabs,
    firstSeenAt: discoverItems.firstSeenAt,
    source: discoverItems.source,
    frTitle: discoverItems.frTitle,
    frCoverUrl: discoverItems.frCoverUrl,
    frIsbn13: discoverItems.frIsbn13,
    editionLanguage: discoverItems.editionLanguage,
    releaseDate: discoverItems.releaseDate,
    publisher: discoverItems.publisher,
  },
};

@Injectable()
export class DiscoverRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Replaces one feed's entries and upserts its books in one transaction. A field this feed does not
   * carry keeps what another feed stored; languages and genre tabs add up; a French prize's `fr` request
   * language outlives the `en` other feeds assume. A snapshot feed also keeps tonight's ranking.
   */
  async replaceFeed(feed: FeedResult, now = new Date(), options: ReplaceFeedOptions = {}): Promise<void> {
    const books = [...new Map(feed.entries.map((entry) => [entry.book.goodreadsId, entry.book])).values()];
    const filterLanguage = feed.filterLanguage ?? feed.language;
    const tabsOf = new Map<string, Set<DiscoverGenreTab>>();
    for (const entry of feed.entries) {
      if (!GENRE_TAB_SET.has(entry.tab)) continue;
      const tabs = tabsOf.get(entry.book.goodreadsId) ?? new Set<DiscoverGenreTab>();
      tabs.add(entry.tab as DiscoverGenreTab);
      tabsOf.set(entry.book.goodreadsId, tabs);
    }
    const order = options.sourceOrder?.length
      ? sql`ARRAY[${sql.join(
          options.sourceOrder.map((key) => sql`${key}`),
          sql`, `,
        )}]::text[]`
      : sql`ARRAY[]::text[]`;
    const rankOf = (column: SQL) => sql`coalesce(array_position(${order}, ${column}::text), 1000)`;
    const wins = sql`(${discoverItems.titleSource} is null or ${rankOf(sql`excluded.title_source`)} <= ${rankOf(sql`${discoverItems.titleSource}`)})`;
    await this.db.transaction(async (tx) => {
      const ids = new Map<string, number>();
      if (books.length > 0) {
        const rows = await tx
          .insert(discoverItems)
          .values(
            books.map((book) => ({
              source: book.source ?? DISCOVER_SOURCE_GOODREADS,
              sourceId: book.goodreadsId,
              title: book.title,
              authors: book.authors,
              coverUrl: book.coverUrl,
              description: book.description,
              avgRating: book.avgRating,
              ratingsCount: book.ratingsCount,
              publishedYear: book.publishedYear,
              language: feed.language,
              languages: filterLanguage ? [filterLanguage] : [],
              genreTabs: [...(tabsOf.get(book.goodreadsId) ?? [])].sort(),
              titleSource: options.titleSource ?? null,
              frIsbn13: book.source === 'title' ? (book.isbn13 ?? null) : null,
              releaseDate: book.releaseDate ?? null,
              publisher: book.publisher ?? null,
              updatedAt: now,
            })),
          )
          .onConflictDoUpdate({
            target: [discoverItems.source, discoverItems.sourceId],
            set: {
              title: sql`case when ${wins} then excluded.title else ${discoverItems.title} end`,
              titleSource: sql`case when ${wins} then excluded.title_source else ${discoverItems.titleSource} end`,
              authors: sql`case when jsonb_array_length(excluded.authors) > 0 then excluded.authors else ${discoverItems.authors} end`,
              coverUrl: sql`case when ${wins} then coalesce(excluded.cover_url, ${discoverItems.coverUrl}) else coalesce(${discoverItems.coverUrl}, excluded.cover_url) end`,
              description: sql`coalesce(excluded.description, ${discoverItems.description})`,
              avgRating: sql`coalesce(excluded.avg_rating, ${discoverItems.avgRating})`,
              ratingsCount: sql`coalesce(excluded.ratings_count, ${discoverItems.ratingsCount})`,
              publishedYear: sql`coalesce(excluded.published_year, ${discoverItems.publishedYear})`,
              releaseDate: sql`coalesce(excluded.release_date, ${discoverItems.releaseDate})`,
              publisher: sql`coalesce(excluded.publisher, ${discoverItems.publisher})`,
              language: sql`case when ${discoverItems.language} = 'fr' then 'fr' else coalesce(excluded.language, ${discoverItems.language}) end`,
              languages: jsonbUnion(sql`${discoverItems.languages}`, sql`excluded.languages`),
              genreTabs: jsonbUnion(sql`${discoverItems.genreTabs}`, sql`excluded.genre_tabs`),
              frIsbn13: sql`coalesce(excluded.fr_isbn13, ${discoverItems.frIsbn13})`,
              updatedAt: now,
            },
          })
          .returning({ id: discoverItems.id, sourceId: discoverItems.sourceId });
        for (const row of rows) ids.set(row.sourceId, row.id);
      }
      const ownEntries = eq(discoverEntries.feedKey, feed.feedKey);
      await tx.delete(discoverEntries).where(options.fromRank ? and(ownEntries, gte(discoverEntries.rank, options.fromRank)) : ownEntries);
      if (feed.entries.length > 0) {
        await tx.insert(discoverEntries).values(
          feed.entries.map((entry) => ({
            feedKey: feed.feedKey,
            shelf: feed.shelf,
            tab: entry.tab,
            itemId: ids.get(entry.book.goodreadsId)!,
            rank: entry.rank,
            awardName: entry.award?.name ?? null,
            awardYear: entry.award?.year ?? null,
            awardRole: entry.award?.role ?? null,
            votes: entry.votes ?? null,
          })),
        );
      }
      if (feed.snapshot && options.snapshotDate) await this.writeSnapshot(tx, feed, ids, options.snapshotDate);
      if (!options.fromRank) await this.recordSuccess(tx, feed.feedKey, books.length, now);
    });
  }

  /** Tonight's ranking of a chart, replacing any earlier one of the same night. */
  private async writeSnapshot(tx: Pick<Db, 'insert' | 'delete'>, feed: FeedResult, ids: ReadonlyMap<string, number>, chartDate: string) {
    await tx
      .delete(discoverChartSnapshots)
      .where(and(eq(discoverChartSnapshots.feedKey, feed.feedKey), eq(discoverChartSnapshots.chartDate, chartDate)));
    const best = new Map<number, number>();
    for (const entry of feed.entries) {
      const itemId = ids.get(entry.book.goodreadsId);
      if (itemId !== undefined && (best.get(itemId) ?? Infinity) > entry.rank) best.set(itemId, entry.rank);
    }
    if (best.size === 0) return;
    await tx
      .insert(discoverChartSnapshots)
      .values([...best].map(([itemId, rank]) => ({ feedKey: feed.feedKey, chartDate, itemId, rank })))
      .onConflictDoNothing();
  }

  /** A feed with no stored books of its own, such as a Choice year index. */
  async markFeedOk(feedKey: string, itemCount: number, now = new Date()): Promise<void> {
    await this.recordSuccess(this.db, feedKey, itemCount, now);
  }

  /** Keeps the feed's rows and its last success; only the attempt and the error change. */
  async markFeedFailed(feedKey: string, error: string, now = new Date()): Promise<void> {
    const lastError = error.slice(0, 500);
    await this.db
      .insert(discoverFeeds)
      .values({ feedKey, lastAttemptAt: now, lastError })
      .onConflictDoUpdate({ target: discoverFeeds.feedKey, set: { lastAttemptAt: now, lastError } });
  }

  private async recordSuccess(db: Pick<Db, 'insert'>, feedKey: string, itemCount: number, now: Date): Promise<void> {
    const values = { lastAttemptAt: now, lastSuccessAt: now, lastError: null, itemCount };
    await db
      .insert(discoverFeeds)
      .values({ feedKey, ...values })
      .onConflictDoUpdate({ target: discoverFeeds.feedKey, set: values });
  }

  async listFeeds(): Promise<StoredDiscoverFeed[]> {
    return this.db.select().from(discoverFeeds).orderBy(asc(discoverFeeds.feedKey));
  }

  async deleteFeeds(feedKeys: readonly string[]): Promise<void> {
    if (feedKeys.length === 0) return;
    await this.db.transaction(async (tx) => {
      await tx.delete(discoverEntries).where(inArray(discoverEntries.feedKey, [...feedKeys]));
      await tx.delete(discoverFeeds).where(inArray(discoverFeeds.feedKey, [...feedKeys]));
    });
  }

  /** Books no feed lists any more and no kept chart night ranked: the month and year standings still need those. */
  async deleteOrphanItems(): Promise<number> {
    const rows = await this.db
      .delete(discoverItems)
      .where(
        and(
          notExists(
            this.db
              .select({ one: sql`1` })
              .from(discoverEntries)
              .where(eq(discoverEntries.itemId, discoverItems.id)),
          ),
          notExists(
            this.db
              .select({ one: sql`1` })
              .from(discoverChartSnapshots)
              .where(eq(discoverChartSnapshots.itemId, discoverItems.id)),
          ),
        ),
      )
      .returning({ id: discoverItems.id });
    return rows.length;
  }

  /** Whether a stored book shows this cover, its own or its French edition's. */
  async knowsCover(url: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: discoverItems.id })
      .from(discoverItems)
      .where(or(eq(discoverItems.coverUrl, url), eq(discoverItems.frCoverUrl, url)))
      .limit(1);
    return rows.length > 0;
  }

  /** Every cover a stored book may show, its own and its French edition's. */
  async coverUrls(): Promise<string[]> {
    const rows = await this.db.execute<{ url: string }>(
      sql`select ${discoverItems.coverUrl} as url from ${discoverItems} where ${discoverItems.coverUrl} is not null
          union select ${discoverItems.frCoverUrl} from ${discoverItems} where ${discoverItems.frCoverUrl} is not null`,
    );
    return rows.rows.map((row) => row.url);
  }

  /** Entries matching every given condition, with their books, best place first. */
  async entries(filter: EntryFilter): Promise<StoredDiscoverEntry[]> {
    const conditions: SQL[] = [];
    if (filter.tabs) conditions.push(filter.tabs.length ? inArray(discoverEntries.tab, [...filter.tabs]) : sql`false`);
    if (filter.feedKeys) conditions.push(filter.feedKeys.length ? inArray(discoverEntries.feedKey, [...filter.feedKeys]) : sql`false`);
    if (filter.shelves) conditions.push(filter.shelves.length ? inArray(discoverEntries.shelf, [...filter.shelves]) : sql`false`);
    const rows = await this.db
      .select(entryColumns)
      .from(discoverEntries)
      .innerJoin(discoverItems, eq(discoverItems.id, discoverEntries.itemId))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(asc(discoverEntries.rank), asc(discoverEntries.feedKey), asc(discoverEntries.id));
    return rows as StoredDiscoverEntry[];
  }

  /** Stored books by id, for books only the chart history still ranks. */
  async itemsByIds(ids: readonly number[]): Promise<StoredDiscoverItem[]> {
    if (ids.length === 0) return [];
    const rows = await this.db
      .select(entryColumns.item)
      .from(discoverItems)
      .where(inArray(discoverItems.id, [...ids]));
    return rows as StoredDiscoverItem[];
  }

  /** Stored books by Goodreads id, whether or not a feed still lists them. */
  /** A book Discover keeps by title and author only (no Goodreads match), by its key. */
  async titleItem(key: string): Promise<StoredDiscoverItem | null> {
    const [row] = await this.db
      .select(entryColumns.item)
      .from(discoverItems)
      .where(and(eq(discoverItems.source, DISCOVER_SOURCE_TITLE), eq(discoverItems.sourceId, key)))
      .limit(1);
    return (row as StoredDiscoverItem | undefined) ?? null;
  }

  async itemsByGoodreadsIds(goodreadsIds: readonly string[]): Promise<StoredDiscoverItem[]> {
    if (goodreadsIds.length === 0) return [];
    const rows = await this.db
      .select(entryColumns.item)
      .from(discoverItems)
      .where(and(eq(discoverItems.source, DISCOVER_SOURCE_GOODREADS), inArray(discoverItems.sourceId, [...goodreadsIds])));
    return rows as StoredDiscoverItem[];
  }

  /** Every entry of these books, in any tab, for the "also" line on a card. */
  async entriesOfItems(itemIds: readonly number[]): Promise<StoredDiscoverEntry[]> {
    if (itemIds.length === 0) return [];
    const rows = await this.db
      .select(entryColumns)
      .from(discoverEntries)
      .innerJoin(discoverItems, eq(discoverItems.id, discoverEntries.itemId))
      .where(inArray(discoverEntries.itemId, [...itemIds]))
      .orderBy(asc(discoverEntries.rank), asc(discoverEntries.id));
    return rows as StoredDiscoverEntry[];
  }
}
