import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { GOODREADS_OWN_SOURCE_ID, GOODREADS_PROVIDER_KEY, type GoodreadsRequests } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { groupRequests } from './goodreads-requests';
import { parseGoodreadsRun } from './goodreads-run';

type Db = NodePgDatabase<typeof schema>;

/** Kept in user_preferences rather than its own table: a few hundred books per user, and no migration to carry. */
export const GOODREADS_SNAPSHOT_CATEGORY = 'goodreads-shelves';

/** One followed source as the sync job last left it, without its books. */
export interface GoodreadsSyncSource {
  id: string;
  name: string;
  addedAt: string;
  lastSyncedAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  /** When the sync job last began reading it. */
  startedAt: string | null;
}

/** One account's sync times and sources, with how many books each source holds. */
export interface GoodreadsSyncState {
  userId: number;
  userName: string;
  lastSyncedAt: string | null;
  syncRequestedAt: string | null;
  /** The run under way, as the sync job last reported it. */
  run: { startedAt: string; beatAt: string } | null;
  sources: GoodreadsSyncSource[];
  counts: Record<string, number>;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

@Injectable()
export class GoodreadsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async findSnapshot(userId: number): Promise<Record<string, unknown> | null> {
    const row = await this.db.query.userPreferences.findFirst({
      where: and(eq(schema.userPreferences.userId, userId), eq(schema.userPreferences.category, GOODREADS_SNAPSHOT_CATEGORY)),
    });
    return (row?.data as Record<string, unknown> | undefined) ?? null;
  }

  async saveSnapshot(userId: number, data: Record<string, unknown>): Promise<void> {
    const now = new Date();
    await this.db
      .insert(schema.userPreferences)
      .values({ userId, category: GOODREADS_SNAPSHOT_CATEGORY, data, updatedAt: now })
      .onConflictDoUpdate({
        target: [schema.userPreferences.userId, schema.userPreferences.category],
        set: { data, updatedAt: now },
      });
  }

  /** Every account's sync state, or one account's. The books stay in the database: only their count per source is read. */
  async findSyncStates(userId: number | null): Promise<GoodreadsSyncState[]> {
    const result = await this.db.execute(sql`
      select up.user_id, u.name as user_name,
        up.data->>'lastSyncedAt' as last_synced_at,
        up.data->>'syncRequestedAt' as sync_requested_at,
        up.data->'sources' as sources,
        up.data->'run' as run,
        (select coalesce(jsonb_object_agg(counted.source, counted.books), '{}'::jsonb)
           from (select coalesce(item->>'source', ${GOODREADS_OWN_SOURCE_ID}::text) as source, count(*)::int as books
                   from jsonb_array_elements(case when jsonb_typeof(up.data->'items') = 'array' then up.data->'items' else '[]'::jsonb end) as item
                  group by 1) as counted) as counts
      from ${schema.userPreferences} up
      join ${schema.users} u on u.id = up.user_id
      where up.category = ${GOODREADS_SNAPSHOT_CATEGORY} ${userId === null ? sql`` : sql`and up.user_id = ${userId}`}
      order by up.user_id
    `);
    return result.rows.map((row) => {
      const lastSyncedAt = text(row.last_synced_at);
      const counts = (row.counts ?? {}) as Record<string, number>;
      const stored = Array.isArray(row.sources) ? (row.sources as Record<string, unknown>[]) : [];
      const sources: GoodreadsSyncSource[] = stored
        .filter((source) => typeof source.id === 'string')
        .map((source) => ({
          id: source.id as string,
          name: text(source.name) ?? (source.id as string),
          addedAt: text(source.addedAt) ?? new Date(0).toISOString(),
          lastSyncedAt: text(source.lastSyncedAt),
          lastError: text(source.lastError),
          lastErrorAt: text(source.lastErrorAt),
          startedAt: text(source.startedAt),
        }));
      // A snapshot saved before sources existed holds her own shelves only.
      if (!sources.some((source) => source.id === GOODREADS_OWN_SOURCE_ID)) {
        sources.unshift({
          id: GOODREADS_OWN_SOURCE_ID,
          name: 'My shelves',
          addedAt: lastSyncedAt ?? new Date(0).toISOString(),
          lastSyncedAt: (counts[GOODREADS_OWN_SOURCE_ID] ?? 0) > 0 ? lastSyncedAt : null,
          lastError: null,
          lastErrorAt: null,
          startedAt: null,
        });
      }
      return {
        userId: Number(row.user_id),
        userName: text(row.user_name) ?? '',
        lastSyncedAt,
        syncRequestedAt: text(row.sync_requested_at),
        run: parseGoodreadsRun(row.run),
        sources,
        counts,
      };
    });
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
