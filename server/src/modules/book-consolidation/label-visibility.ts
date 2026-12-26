import type { ContentFilterRules } from '@bookorbit/types';
import { eq, inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';

function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

type LabelDb = Pick<NodePgDatabase<typeof schema>, 'select' | 'execute'>;

export interface LabelRow {
  bookId: number;
  id: number;
  name: string;
}

export interface RestrictedReader {
  userId: number;
  rules: ContentFilterRules;
}

export function passesFilter(rules: ContentFilterRules, tagIds: ReadonlySet<number>, genreIds: ReadonlySet<number>): boolean {
  const includeTags = rules.includeTagIds.length > 0;
  const includeGenres = rules.includeGenreIds.length > 0;
  if (includeTags || includeGenres) {
    const tagHit = includeTags && rules.includeTagIds.some((id) => tagIds.has(id));
    const genreHit = includeGenres && rules.includeGenreIds.some((id) => genreIds.has(id));
    if (!tagHit && !genreHit) return false;
  }
  if (rules.excludeTagIds.some((id) => tagIds.has(id))) return false;
  if (rules.excludeGenreIds.some((id) => genreIds.has(id))) return false;
  return true;
}

export interface LabelVisibilityChange {
  id: number;
  name: string;
  widens: boolean;
}

/** The merged-away books' labels that would show the kept book to a filtered reader, or hide it. */
export function labelsChangingVisibility(
  kind: 'tag' | 'genre',
  targetId: number,
  labels: { tags: readonly LabelRow[]; genres: readonly LabelRow[] },
  readers: readonly RestrictedReader[],
): LabelVisibilityChange[] {
  const targetTags = new Set(labels.tags.filter((row) => row.bookId === targetId).map((row) => row.id));
  const targetGenres = new Set(labels.genres.filter((row) => row.bookId === targetId).map((row) => row.id));
  const seen = new Set(kind === 'tag' ? targetTags : targetGenres);
  const changes: LabelVisibilityChange[] = [];
  for (const row of kind === 'tag' ? labels.tags : labels.genres) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    let widens = false;
    let narrows = false;
    for (const reader of readers) {
      const nextTags = kind === 'tag' ? new Set([...targetTags, row.id]) : targetTags;
      const nextGenres = kind === 'genre' ? new Set([...targetGenres, row.id]) : targetGenres;
      const before = passesFilter(reader.rules, targetTags, targetGenres);
      const after = passesFilter(reader.rules, nextTags, nextGenres);
      if (!before && after) widens = true;
      if (before && !after) narrows = true;
    }
    if (widens || narrows) changes.push({ id: row.id, name: row.name, widens });
  }
  return changes;
}

export async function loadTagsAndGenres(db: LabelDb, bookIds: number[]) {
  if (bookIds.length === 0) return { tags: [], genres: [] };
  const [tags, genres] = await Promise.all([
    db
      .select({ bookId: schema.bookTags.bookId, id: schema.tags.id, name: schema.tags.name })
      .from(schema.bookTags)
      .innerJoin(schema.tags, eq(schema.tags.id, schema.bookTags.tagId))
      .where(inArray(schema.bookTags.bookId, bookIds)),
    db
      .select({ bookId: schema.bookGenres.bookId, id: schema.genres.id, name: schema.genres.name })
      .from(schema.bookGenres)
      .innerJoin(schema.genres, eq(schema.genres.id, schema.bookGenres.genreId))
      .where(inArray(schema.bookGenres.bookId, bookIds)),
  ]);
  return { tags, genres };
}

export async function findRestrictedReaders(db: LabelDb, libraryId: number): Promise<RestrictedReader[]> {
  const rows = rowsOf<{ user_id: number; kind: 'tag' | 'genre'; filter_type: 'include' | 'exclude'; item_id: number }>(
    await db.execute(sql`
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
