import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { AccessLevel, ContentFilterRules } from '@bookorbit/types';

import { DB } from '../../db/db.module';
import * as schema from '../../db/schema';
import { libraries, userLibraryAccess } from '../../db/schema';

/**
 * The one place that reads a requesting user's own library grants. Everything else asks
 * `LibraryScopeService`, so an API key's library limit applies everywhere at once.
 */
export interface RestrictedReader {
  userId: number;
  rules: ContentFilterRules;
}

function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

@Injectable()
export class LibraryScopeRepository {
  constructor(@Inject(DB) private readonly db: NodePgDatabase<typeof schema>) {}

  async findAllIds(): Promise<number[]> {
    const rows = await this.db.select({ id: libraries.id }).from(libraries).orderBy(libraries.displayOrder, libraries.name);
    return rows.map(({ id }) => id);
  }

  async findExistingIds(ids: readonly number[]): Promise<number[]> {
    if (ids.length === 0) return [];
    const rows = await this.db
      .select({ id: libraries.id })
      .from(libraries)
      .where(inArray(libraries.id, [...ids]))
      .orderBy(libraries.displayOrder, libraries.name);
    return rows.map(({ id }) => id);
  }

  findGrantedLevels(userId: number, accessLevels?: readonly AccessLevel[]): Promise<{ id: number; accessLevel: AccessLevel }[]> {
    return this.db
      .select({ id: libraries.id, accessLevel: userLibraryAccess.accessLevel })
      .from(libraries)
      .innerJoin(
        userLibraryAccess,
        and(
          eq(userLibraryAccess.libraryId, libraries.id),
          eq(userLibraryAccess.userId, userId),
          accessLevels ? inArray(userLibraryAccess.accessLevel, [...accessLevels]) : undefined,
        ),
      )
      .orderBy(libraries.displayOrder, libraries.name);
  }

  async findIsSuperuser(userId: number): Promise<boolean> {
    const row = await this.db.query.users.findFirst({ columns: { isSuperuser: true }, where: eq(schema.users.id, userId) });
    return row?.isSuperuser === true;
  }

  async findGrantedLevel(userId: number, libraryId: number): Promise<AccessLevel | null> {
    const row = await this.db.query.userLibraryAccess.findFirst({
      columns: { accessLevel: true },
      where: and(eq(userLibraryAccess.userId, userId), eq(userLibraryAccess.libraryId, libraryId)),
    });
    return row?.accessLevel ?? null;
  }

  /** Accounts holding this library whose content filters hide some of its books. */
  async findRestrictedReaders(libraryId: number): Promise<RestrictedReader[]> {
    const rows = rowsOf<{ user_id: number; kind: 'tag' | 'genre'; filter_type: 'include' | 'exclude'; item_id: number }>(
      await this.db.execute(sql`
        with readers as (
          select a.user_id from user_library_access a join users u on u.id = a.user_id
          where a.library_id = ${libraryId} and not u.is_superuser
        )
        select t.user_id, 'tag' as kind, t.filter_type::text as filter_type, t.tag_id as item_id
        from user_content_filter_tags t join readers r on r.user_id = t.user_id
        union all
        select g.user_id, 'genre', g.filter_type::text, g.genre_id
        from user_content_filter_genres g join readers r on r.user_id = g.user_id
      `),
    );
    const byUser = new Map<number, ContentFilterRules>();
    for (const row of rows) {
      const userId = Number(row.user_id);
      const rules = byUser.get(userId) ?? { includeTagIds: [], excludeTagIds: [], includeGenreIds: [], excludeGenreIds: [] };
      const key = `${row.filter_type}${row.kind === 'tag' ? 'TagIds' : 'GenreIds'}` as keyof Omit<ContentFilterRules, 'exemptRequestsFromUserId'>;
      rules[key].push(Number(row.item_id));
      byUser.set(userId, rules);
    }
    return [...byUser].map(([userId, rules]) => ({ userId, rules }));
  }
}
