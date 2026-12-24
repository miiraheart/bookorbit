import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { DiscoverGenreTab } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { discoverLists } from '../../db/schema';
import type { ParsedListCard } from './parsers/goodreads-list-tag.parser';
import type { ListHeader } from './parsers/goodreads-table.parser';

type Db = NodePgDatabase<typeof schema>;

export type StoredDiscoverList = typeof discoverLists.$inferSelect;

/** The public lists seen in the genre catalogues, and how far each list's books have been read. */
@Injectable()
export class DiscoverListsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** A genre's catalogue as just read: its lists in page order. Lists it no longer shows lose that genre. */
  async replaceCatalogue(tab: DiscoverGenreTab, lists: readonly ParsedListCard[], now = new Date()): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(discoverLists)
        .set({ tagRanks: sql`${discoverLists.tagRanks} - ${tab}::text` })
        .where(sql`${discoverLists.tagRanks} ? ${tab}::text`);
      for (const [index, list] of lists.entries()) {
        const rank = sql`jsonb_build_object(${tab}::text, ${index + 1}::int)`;
        await tx
          .insert(discoverLists)
          .values({
            id: list.id,
            path: list.path,
            title: list.title,
            bookCount: list.bookCount,
            voters: list.voters,
            covers: list.covers,
            tagRanks: { [tab]: index + 1 },
            catalogueSeenAt: now,
          })
          .onConflictDoUpdate({
            target: discoverLists.id,
            set: {
              path: list.path,
              title: list.title,
              bookCount: sql`coalesce(${list.bookCount}::int, ${discoverLists.bookCount})`,
              voters: sql`coalesce(${list.voters}::int, ${discoverLists.voters})`,
              covers: list.covers.length > 0 ? list.covers : sql`${discoverLists.covers}`,
              tagRanks: sql`${discoverLists.tagRanks} || ${rank}`,
              catalogueSeenAt: now,
            },
          });
      }
    });
  }

  async all(): Promise<StoredDiscoverList[]> {
    return this.db.select().from(discoverLists);
  }

  async find(id: string): Promise<StoredDiscoverList | null> {
    const [row] = await this.db.select().from(discoverLists).where(eq(discoverLists.id, id)).limit(1);
    return row ?? null;
  }

  /** After a page of the list was read: how many pages are stored, whether Goodreads has more, and its current name and size. */
  async markFetched(id: string, pages: number, hasMore: boolean, header: ListHeader, now = new Date()): Promise<void> {
    await this.db
      .update(discoverLists)
      .set({
        pages,
        hasMore,
        fetchedAt: now,
        ...(header.title ? { title: header.title } : {}),
        ...(header.bookCount !== null ? { bookCount: header.bookCount } : {}),
        ...(header.voters !== null ? { voters: header.voters } : {}),
      })
      .where(eq(discoverLists.id, id));
  }

  /** Whether a stored list card shows this cover. */
  async knowsCover(url: string): Promise<boolean> {
    const rows = await this.db.execute<{ known: boolean }>(
      sql`select exists (select 1 from ${discoverLists} where ${discoverLists.covers} ? ${url}) as known`,
    );
    return rows.rows[0]?.known === true;
  }

  /** Every cover a stored list card shows. */
  async coverUrls(): Promise<string[]> {
    const rows = await this.db.execute<{ url: string }>(
      sql`select distinct jsonb_array_elements_text(${discoverLists.covers}) as url from ${discoverLists}`,
    );
    return rows.rows.map((row) => row.url);
  }
}

/** The lists a genre shows first in its catalogue, best placed first. */
export function topListsOf(lists: readonly StoredDiscoverList[], tab: DiscoverGenreTab, limit: number): StoredDiscoverList[] {
  return lists
    .filter((list) => typeof list.tagRanks[tab] === 'number')
    .sort((a, b) => a.tagRanks[tab]! - b.tagRanks[tab]!)
    .slice(0, limit);
}
