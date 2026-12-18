import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { wordLookupCache } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export type WordCacheKind = 'translate' | 'segment' | 'verb' | 'conjugation' | 'define' | 'explain';

@Injectable()
export class WordsCacheRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** The stored payload, marking the entry as used now. */
  async take<T>(kind: WordCacheKind, keyHash: string): Promise<T | null> {
    const [row] = await this.db
      .update(wordLookupCache)
      .set({ lastUsedAt: sql`now()` })
      .where(and(eq(wordLookupCache.kind, kind), eq(wordLookupCache.keyHash, keyHash)))
      .returning({ payload: wordLookupCache.payload });
    return row ? (row.payload as T) : null;
  }

  /** Several stored payloads by key, read in one query; keys with nothing stored are left out. Does not mark them used. */
  async takeMany<T>(kind: WordCacheKind, keyHashes: readonly string[]): Promise<Map<string, T>> {
    if (keyHashes.length === 0) return new Map();
    const rows = await this.db
      .select({ keyHash: wordLookupCache.keyHash, payload: wordLookupCache.payload })
      .from(wordLookupCache)
      .where(and(eq(wordLookupCache.kind, kind), inArray(wordLookupCache.keyHash, [...new Set(keyHashes)])));
    return new Map(rows.map((row) => [row.keyHash, row.payload as T]));
  }

  async put(kind: WordCacheKind, keyHash: string, payload: unknown, keep = false): Promise<void> {
    await this.db
      .insert(wordLookupCache)
      .values({ kind, keyHash, payload, keep })
      .onConflictDoUpdate({
        target: [wordLookupCache.kind, wordLookupCache.keyHash],
        set: { payload, lastUsedAt: sql`now()`, keep: sql`${wordLookupCache.keep} or ${keep}` },
      });
  }

  /** Keeps an entry for good: a saved word relies on it. */
  async keep(kind: WordCacheKind, keyHash: string): Promise<void> {
    await this.db
      .update(wordLookupCache)
      .set({ keep: true })
      .where(and(eq(wordLookupCache.kind, kind), eq(wordLookupCache.keyHash, keyHash)));
  }

  /** Removes entries no saved word relies on that were not used since `before`. */
  async sweep(before: Date): Promise<number> {
    const result = await this.db.delete(wordLookupCache).where(and(eq(wordLookupCache.keep, false), lt(wordLookupCache.lastUsedAt, before)));
    return result.rowCount ?? 0;
  }
}
