import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  GOODREADS_OWN_SOURCE_ID,
  GOODREADS_PROVIDER_KEY,
  type GoodreadsRequests,
  type GoodreadsSort,
  type GoodreadsStoredItem,
} from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { goodreadsItemBooks, goodreadsItems, goodreadsSources } from '../../db/schema';
import { accentInsensitiveIlike, buildSearchPattern } from '../../common/utils/accent-insensitive-search.utils';
import { groupRequests } from './goodreads-requests';

type Db = NodePgDatabase<typeof schema>;
type ItemRow = typeof goodreadsItems.$inferSelect;
type SourceRow = typeof goodreadsSources.$inferSelect;

export interface SourceCounts {
  sourceId: number;
  total: number;
  newCount: number;
}

export interface ShelfCounts extends SourceCounts {
  shelf: string;
}

/** Books first listed after a source's first import stay new this long. */
const NEW_FOR_MS = 7 * 24 * 60 * 60 * 1000;

/** Enough for the longest series on one shelf set, still one bounded card query. */
const GOODREADS_RELATED_CAP = 40;

/** A book is listed until a push leaves it out; its row stays, marked removed, so its first-seen date survives. */
export const listedItem = isNull(goodreadsItems.removedAt);
const active = listedItem;

/** The same folding as the page did in memory: accents, case and punctuation ignored. */
const nameKey = (value: SQL) => sql`lower(regexp_replace(public.bookorbit_unaccent(${value}), '[^[:alnum:]]+', '', 'g'))`;

function isNew(since: Date): SQL<boolean> {
  return sql<boolean>`(${goodreadsSources.baselineAt} is not null and ${goodreadsItems.firstSeenAt} > ${goodreadsSources.baselineAt} and ${goodreadsItems.firstSeenAt} > ${since})`;
}

function toStored(row: ItemRow, slug: string, bookIds: number[]): GoodreadsStoredItem {
  return {
    key: row.itemKey,
    goodreadsId: row.goodreadsId,
    title: row.title,
    authors: row.authors,
    rating: row.rating,
    isbn13: row.isbn13,
    coverUrl: row.coverUrl,
    readAt: row.readAt,
    shelves: row.shelves,
    bookIds,
    source: slug,
    firstSeenAt: row.firstSeenAt.toISOString(),
  };
}

const ORDER: Record<GoodreadsSort, SQL[]> = {
  newest: [desc(goodreadsItems.firstSeenAt), sql`lower(${goodreadsItems.title})`, asc(goodreadsItems.id)],
  title: [sql`lower(${goodreadsItems.title})`, asc(goodreadsItems.id)],
  author: [sql`lower(coalesce(${goodreadsItems.authors}[1], ''))`, sql`lower(${goodreadsItems.title})`, asc(goodreadsItems.id)],
};

/** Reads of a user's Goodreads books. Every query names the user: a source id is never read alone. */
@Injectable()
export class GoodreadsItemsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async counts(userId: number, now: number): Promise<{ sources: SourceCounts[]; shelves: ShelfCounts[] }> {
    const since = new Date(now - NEW_FOR_MS);
    const result = await this.db.execute(sql`
      select i.source_id, shelf, grouping(shelf) = 1 as whole_source, count(distinct i.id)::int as total,
        count(distinct i.id) filter (where s.baseline_at is not null and i.first_seen_at > s.baseline_at and i.first_seen_at > ${since})::int as new_count
      from goodreads_items i
      join goodreads_sources s on s.id = i.source_id
      left join lateral unnest(i.shelves) as shelf on true
      where i.user_id = ${userId} and i.removed_at is null
      group by grouping sets ((i.source_id), (i.source_id, shelf))
    `);
    const rows = (
      result as unknown as { rows: { source_id: number; shelf: string | null; whole_source: boolean; total: number; new_count: number }[] }
    ).rows;
    const bySource = new Map<number, SourceCounts>();
    const shelves: ShelfCounts[] = [];
    for (const row of rows) {
      const counts = { sourceId: row.source_id, total: row.total, newCount: row.new_count };
      if (row.whole_source) bySource.set(row.source_id, counts);
      else if (row.shelf !== null) shelves.push({ ...counts, shelf: row.shelf });
    }
    return { sources: [...bySource.values()], shelves };
  }

  async page(params: {
    userId: number;
    source: SourceRow;
    shelf: string;
    q: string;
    sort: GoodreadsSort;
    offset: number;
    limit: number;
    now: number;
  }): Promise<{ total: number; items: { item: GoodreadsStoredItem; isNew: boolean }[] }> {
    const where = and(
      eq(goodreadsItems.userId, params.userId),
      eq(goodreadsItems.sourceId, params.source.id),
      active,
      sql`${goodreadsItems.shelves} @> array[${params.shelf}]::text[]`,
      params.q ? accentInsensitiveIlike(goodreadsItems.searchText, buildSearchPattern(params.q)) : undefined,
    );
    const [[{ total }], rows] = await Promise.all([
      this.db.select({ total: count() }).from(goodreadsItems).where(where),
      this.db
        .select({ row: goodreadsItems, isNew: isNew(new Date(params.now - NEW_FOR_MS)) })
        .from(goodreadsItems)
        .innerJoin(goodreadsSources, eq(goodreadsSources.id, goodreadsItems.sourceId))
        .where(where)
        .orderBy(...ORDER[params.sort])
        .offset(params.offset)
        .limit(params.limit),
    ]);
    const bookIds = await this.bookIdsOf(rows.map(({ row }) => row.id));
    return {
      total: total!,
      items: rows.map(({ row, isNew: fresh }) => ({ item: toStored(row, params.source.slug, bookIds.get(row.id) ?? []), isNew: fresh })),
    };
  }

  /** One book of a source, and the same source's other books sharing an author with it, by title. */
  async itemWithRelated(
    userId: number,
    source: SourceRow,
    key: string,
    now: number,
  ): Promise<{ item: GoodreadsStoredItem; isNew: boolean; related: { item: GoodreadsStoredItem; isNew: boolean }[] } | null> {
    const fresh = isNew(new Date(now - NEW_FOR_MS));
    const [found] = await this.db
      .select({ row: goodreadsItems, isNew: fresh })
      .from(goodreadsItems)
      .innerJoin(goodreadsSources, eq(goodreadsSources.id, goodreadsItems.sourceId))
      .where(and(eq(goodreadsItems.userId, userId), eq(goodreadsItems.sourceId, source.id), eq(goodreadsItems.itemKey, key), active))
      .limit(1);
    if (!found) return null;
    const related =
      found.row.authors.length === 0
        ? []
        : await this.db
            .select({ row: goodreadsItems, isNew: fresh })
            .from(goodreadsItems)
            .innerJoin(goodreadsSources, eq(goodreadsSources.id, goodreadsItems.sourceId))
            .where(
              and(
                eq(goodreadsItems.userId, userId),
                eq(goodreadsItems.sourceId, source.id),
                ne(goodreadsItems.id, found.row.id),
                active,
                sql`exists (
                  select 1 from unnest(${goodreadsItems.authors}) as other(name), unnest((select wanted_item.authors from goodreads_items wanted_item where wanted_item.id = ${found.row.id})) as wanted(name)
                  where ${nameKey(sql`other.name`)} = ${nameKey(sql`wanted.name`)} and ${nameKey(sql`wanted.name`)} <> ''
                )`,
              ),
            )
            .orderBy(sql`lower(${goodreadsItems.title})`, asc(goodreadsItems.id))
            .limit(GOODREADS_RELATED_CAP);
    const bookIds = await this.bookIdsOf([found.row.id, ...related.map(({ row }) => row.id)]);
    const stored = ({ row, isNew: isFresh }: { row: ItemRow; isNew: boolean }) => ({
      item: toStored(row, source.slug, bookIds.get(row.id) ?? []),
      isNew: isFresh,
    });
    return { ...stored(found), related: related.map(stored) };
  }

  private async bookIdsOf(itemIds: number[]): Promise<Map<number, number[]>> {
    if (itemIds.length === 0) return new Map();
    const rows = await this.db
      .select({ itemId: goodreadsItemBooks.itemId, bookId: goodreadsItemBooks.bookId })
      .from(goodreadsItemBooks)
      .where(inArray(goodreadsItemBooks.itemId, itemIds))
      .orderBy(asc(goodreadsItemBooks.bookId));
    const byItem = new Map<number, number[]>();
    for (const { itemId, bookId } of rows) byItem.set(itemId, [...(byItem.get(itemId) ?? []), bookId]);
    return byItem;
  }

  /** Library copies per Goodreads id, from every source of the user. */
  async bookIdsByGoodreadsIds(userId: number, goodreadsIds: readonly string[]): Promise<Map<string, number[]>> {
    if (goodreadsIds.length === 0) return new Map();
    const rows = await this.db
      .selectDistinct({ goodreadsId: goodreadsItems.goodreadsId, bookId: goodreadsItemBooks.bookId })
      .from(goodreadsItems)
      .innerJoin(goodreadsItemBooks, eq(goodreadsItemBooks.itemId, goodreadsItems.id))
      .where(and(eq(goodreadsItems.userId, userId), active, inArray(goodreadsItems.goodreadsId, [...goodreadsIds])));
    const byId = new Map<string, number[]>();
    for (const { goodreadsId, bookId } of rows) if (goodreadsId) byId.set(goodreadsId, [...(byId.get(goodreadsId) ?? []), bookId]);
    return byId;
  }

  /** Every listed book of her own source, with its copies. */
  async ownItems(userId: number): Promise<GoodreadsStoredItem[]> {
    const rows = await this.db
      .select({ row: goodreadsItems })
      .from(goodreadsItems)
      .innerJoin(goodreadsSources, eq(goodreadsSources.id, goodreadsItems.sourceId))
      .where(and(eq(goodreadsItems.userId, userId), eq(goodreadsSources.own, true), active));
    const bookIds = await this.bookIdsOf(rows.map(({ row }) => row.id));
    return rows.map(({ row }) => toStored(row, GOODREADS_OWN_SOURCE_ID, bookIds.get(row.id) ?? []));
  }

  /** The first listed book with this Goodreads id on any of the user's sources, her own first. */
  async itemByGoodreadsId(userId: number, goodreadsId: string): Promise<GoodreadsStoredItem | null> {
    const [found] = await this.db
      .select({ row: goodreadsItems, slug: goodreadsSources.slug })
      .from(goodreadsItems)
      .innerJoin(goodreadsSources, eq(goodreadsSources.id, goodreadsItems.sourceId))
      .where(and(eq(goodreadsItems.userId, userId), eq(goodreadsItems.goodreadsId, goodreadsId), active))
      .orderBy(desc(goodreadsSources.own), asc(goodreadsItems.id))
      .limit(1);
    if (!found) return null;
    const bookIds = await this.bookIdsOf([found.row.id]);
    return toStored(found.row, found.slug, bookIds.get(found.row.id) ?? []);
  }

  /** The newest request per Goodreads book and media kind this user made from the Goodreads page. */
  async findRequests(userId: number, goodreadsIds: string[]): Promise<Map<string, GoodreadsRequests>> {
    if (goodreadsIds.length === 0) return new Map();
    const rows = await this.db
      .select({
        id: schema.bookRequests.id,
        status: schema.bookRequests.status,
        providerId: schema.bookRequests.providerId,
        mediaKind: schema.bookRequests.mediaKind,
        selfServe: schema.bookRequests.selfServe,
      })
      .from(schema.bookRequests)
      .where(
        and(
          eq(schema.bookRequests.userId, userId),
          eq(schema.bookRequests.providerKey, GOODREADS_PROVIDER_KEY),
          inArray(schema.bookRequests.providerId, goodreadsIds),
        ),
      )
      .orderBy(desc(schema.bookRequests.id));
    return groupRequests(rows);
  }
}
