import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { discoverItems, discoverSourceCache, discoverTitleMatches } from '../../db/schema';
import { DISCOVER_SOURCE_GOODREADS } from './discover.repository';
import type { SourceCache } from './discover-noosfere-feeds';
import type { MatchStore, StoredMatch } from './discover-title-matcher';

type Db = NodePgDatabase<typeof schema>;

export interface FrenchEdition {
  goodreadsId: string;
  title: string;
  coverUrl: string | null;
  isbn13: string | null;
}

/** French-side data: winners matched by title, and the French edition of books shown with the Français filter. */
@Injectable()
export class DiscoverFrenchRepository implements MatchStore, SourceCache {
  constructor(@Inject(DB) private readonly db: Db) {}

  async matches(keys: readonly string[]): Promise<Map<string, StoredMatch>> {
    if (keys.length === 0) return new Map();
    const rows = await this.db
      .select()
      .from(discoverTitleMatches)
      .where(inArray(discoverTitleMatches.key, [...new Set(keys)]));
    return new Map(rows.map((row) => [row.key, { goodreadsId: row.goodreadsId, checkedAt: row.checkedAt, workId: row.workId }]));
  }

  async saveMatch(key: string, goodreadsId: string | null, now: Date, workId: string | null = null): Promise<void> {
    await this.db
      .insert(discoverTitleMatches)
      .values({ key, goodreadsId, workId, checkedAt: now })
      .onConflictDoUpdate({ target: discoverTitleMatches.key, set: { goodreadsId, workId, checkedAt: now } });
  }

  async sources(keys: readonly string[]): Promise<Map<string, unknown>> {
    if (keys.length === 0) return new Map();
    const rows = await this.db
      .select()
      .from(discoverSourceCache)
      .where(inArray(discoverSourceCache.key, [...new Set(keys)]));
    return new Map(rows.map((row) => [row.key, row.data]));
  }

  async saveSource(key: string, data: unknown, now: Date): Promise<void> {
    await this.db
      .insert(discoverSourceCache)
      .values({ key, data, checkedAt: now })
      .onConflictDoUpdate({ target: discoverSourceCache.key, set: { data, checkedAt: now } });
  }

  /** Goodreads books in the French filter whose French edition was never looked for, or not for `olderThan`; newest first. */
  async needingFrench(olderThan: Date, limit: number): Promise<string[]> {
    const rows = await this.db
      .select({ goodreadsId: discoverItems.sourceId })
      .from(discoverItems)
      .where(
        and(
          eq(discoverItems.source, DISCOVER_SOURCE_GOODREADS),
          sql`${discoverItems.languages} ? 'fr'`,
          or(isNull(discoverItems.frCheckedAt), lt(discoverItems.frCheckedAt, olderThan)),
        ),
      )
      .orderBy(desc(discoverItems.firstSeenAt), desc(discoverItems.id))
      .limit(limit);
    return rows.map((row) => row.goodreadsId);
  }

  /** Records what was found: the French edition of the books that have one, and a check date for all of them. */
  async saveFrench(checked: readonly string[], found: readonly FrenchEdition[], now: Date): Promise<void> {
    if (checked.length === 0) return;
    await this.db.transaction(async (tx) => {
      for (const edition of found) {
        await tx
          .update(discoverItems)
          .set({ frTitle: edition.title, frCoverUrl: edition.coverUrl, frIsbn13: edition.isbn13 })
          .where(and(eq(discoverItems.source, DISCOVER_SOURCE_GOODREADS), eq(discoverItems.sourceId, edition.goodreadsId)));
      }
      await tx
        .update(discoverItems)
        .set({ frCheckedAt: now })
        .where(and(eq(discoverItems.source, DISCOVER_SOURCE_GOODREADS), inArray(discoverItems.sourceId, [...checked])));
    });
  }
}
