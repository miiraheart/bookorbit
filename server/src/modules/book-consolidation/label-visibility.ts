import type { ContentFilterRules } from '@bookorbit/types';
import type { RestrictedReader } from '../../common/library-scope/library-scope.repository';
import { eq, inArray } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';

type LabelDb = Pick<NodePgDatabase<typeof schema>, 'select'>;

export interface LabelRow {
  bookId: number;
  id: number;
  name: string;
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
