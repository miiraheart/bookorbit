import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { WORD_BOOKS_LISTED, WORD_SESSIONS_LISTED, type WordStatus } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { wordAnkiSync, wordOccurrences, words, wordSessions, type WordOccurrenceRow, type WordRow } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

/** A book or a lesson whose places a list shows first. */
export type PlaceScope = { bookId: number; sessionId?: never } | { sessionId: number; bookId?: never };

export interface WordFilters {
  bookId?: number;
  sessionId?: number;
  status?: WordStatus;
  q?: string;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Every query is scoped to one user: no route can read or change another reader's words. */
@Injectable()
export class WordsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Runs `work` in one transaction, taking this reader's saves in turn, so a word and its occurrence land together. */
  savingFor<T>(userId: number, work: (inside: WordsRepository) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('words'), ${userId})`);
      return work(new WordsRepository(tx as unknown as Db));
    });
  }

  async findByLemma(userId: number, language: string, lemma: string): Promise<WordRow | null> {
    const [row] = await this.db
      .select()
      .from(words)
      .where(and(eq(words.userId, userId), eq(words.language, language), eq(words.lemma, lemma)));
    return row ?? null;
  }

  async findById(userId: number, id: number): Promise<WordRow | null> {
    const [row] = await this.db
      .select()
      .from(words)
      .where(and(eq(words.userId, userId), eq(words.id, id)));
    return row ?? null;
  }

  async insertWord(values: typeof words.$inferInsert): Promise<WordRow> {
    const [row] = await this.db
      .insert(words)
      .values(values)
      .onConflictDoUpdate({ target: [words.userId, words.language, words.lemma], set: { updatedAt: sql`now()` } })
      .returning();
    return row!;
  }

  async updateWord(
    userId: number,
    id: number,
    patch: Partial<Pick<WordRow, 'status' | 'translations' | 'notes' | 'definition' | 'pos'>>,
  ): Promise<WordRow | null> {
    const [row] = await this.db
      .update(words)
      .set(patch)
      .where(and(eq(words.userId, userId), eq(words.id, id)))
      .returning();
    return row ?? null;
  }

  /** Deletes the word and hands back the highlights its occurrences drew, for the caller to remove. */
  async deleteWord(userId: number, id: number): Promise<{ bookId: number; annotationId: number }[] | null> {
    return this.db.transaction(async (tx) => {
      const linked = await tx
        .select({ bookId: wordOccurrences.bookId, annotationId: wordOccurrences.annotationId })
        .from(wordOccurrences)
        .where(and(eq(wordOccurrences.userId, userId), eq(wordOccurrences.wordId, id)));
      const deleted = await tx
        .delete(words)
        .where(and(eq(words.userId, userId), eq(words.id, id)))
        .returning({ id: words.id });
      if (deleted.length === 0) return null;
      return linked.flatMap(({ bookId, annotationId }) => (annotationId === null ? [] : [{ bookId, annotationId }]));
    });
  }

  /** The highlights among these that a saved word still marks. */
  async highlightsInUse(userId: number, annotationIds: readonly number[]): Promise<Set<number>> {
    if (annotationIds.length === 0) return new Set();
    const rows = await this.db
      .selectDistinct({ annotationId: wordOccurrences.annotationId })
      .from(wordOccurrences)
      .where(and(eq(wordOccurrences.userId, userId), inArray(wordOccurrences.annotationId, [...new Set(annotationIds)])));
    return new Set(rows.flatMap(({ annotationId }) => (annotationId === null ? [] : [annotationId])));
  }

  async insertOccurrence(values: typeof wordOccurrences.$inferInsert): Promise<WordOccurrenceRow> {
    const [row] = await this.db.insert(wordOccurrences).values(values).returning();
    return row!;
  }

  async deleteOccurrence(userId: number, id: number): Promise<WordOccurrenceRow | null> {
    const [row] = await this.db
      .delete(wordOccurrences)
      .where(and(eq(wordOccurrences.userId, userId), eq(wordOccurrences.id, id)))
      .returning();
    return row ?? null;
  }

  async findOccurrence(userId: number, id: number): Promise<WordOccurrenceRow | null> {
    const [row] = await this.db
      .select()
      .from(wordOccurrences)
      .where(and(eq(wordOccurrences.userId, userId), eq(wordOccurrences.id, id)));
    return row ?? null;
  }

  /** True when the highlight is the reader's own, on that book, and not deleted. */
  async list(userId: number, filters: WordFilters, page: number, pageSize: number): Promise<{ rows: WordRow[]; total: number }> {
    const conditions: SQL[] = [eq(words.userId, userId)];
    if (filters.status) conditions.push(eq(words.status, filters.status));
    if (filters.q?.trim()) {
      const like = `%${escapeLike(filters.q.trim())}%`;
      conditions.push(or(ilike(words.lemma, like), sql`${words.translations}::text ilike ${like}`, ilike(words.notes, like))!);
    }
    if (filters.bookId !== undefined || filters.sessionId !== undefined) {
      const occ: SQL[] = [eq(wordOccurrences.wordId, words.id)];
      if (filters.bookId !== undefined) occ.push(eq(wordOccurrences.bookId, filters.bookId));
      if (filters.sessionId !== undefined) occ.push(eq(wordOccurrences.sessionId, filters.sessionId));
      conditions.push(sql`exists (select 1 from ${wordOccurrences} where ${and(...occ)})`);
    }
    const where = and(...conditions);
    const [{ total } = { total: 0 }] = await this.db.select({ total: count() }).from(words).where(where);
    const rows = await this.db
      .select()
      .from(words)
      .where(where)
      .orderBy(desc(words.updatedAt), desc(words.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    return { rows, total: Number(total) };
  }

  /** The first `perWord` places of each word, oldest first, those of `scope` (a book or a lesson) before any other, in one query. */
  async occurrencesOf(userId: number, wordIds: number[], perWord: number, scope?: PlaceScope): Promise<WordOccurrenceRow[]> {
    const first =
      scope?.bookId !== undefined
        ? sql`case when ${wordOccurrences.bookId} = ${scope.bookId} then 0 else 1 end`
        : scope?.sessionId !== undefined
          ? sql`case when ${wordOccurrences.sessionId} = ${scope.sessionId} then 0 else 1 end`
          : sql`0`;
    if (wordIds.length === 0) return [];
    const ranked = this.db
      .select({
        id: wordOccurrences.id,
        rank: sql<number>`row_number() over (partition by ${wordOccurrences.wordId} order by ${first}, ${wordOccurrences.createdAt}, ${wordOccurrences.id})`.as(
          'rank',
        ),
      })
      .from(wordOccurrences)
      .where(and(eq(wordOccurrences.userId, userId), inArray(wordOccurrences.wordId, wordIds)))
      .as('ranked');
    const rows = await this.db
      .select({ occurrence: wordOccurrences })
      .from(wordOccurrences)
      .innerJoin(ranked, eq(ranked.id, wordOccurrences.id))
      .where(sql`${ranked.rank} <= ${perWord}`)
      .orderBy(ranked.rank);
    return rows.map(({ occurrence }) => occurrence);
  }

  /** How many places each word was met in. */
  async occurrenceCounts(userId: number, wordIds: number[]): Promise<Map<number, number>> {
    if (wordIds.length === 0) return new Map();
    const rows = await this.db
      .select({ wordId: wordOccurrences.wordId, count: count() })
      .from(wordOccurrences)
      .where(and(eq(wordOccurrences.userId, userId), inArray(wordOccurrences.wordId, wordIds)))
      .groupBy(wordOccurrences.wordId);
    return new Map(rows.map((row) => [row.wordId, row.count]));
  }

  /** The books the reader met saved words in, with how many words each, most words first. */
  async bookCounts(userId: number): Promise<{ bookId: number; wordCount: number }[]> {
    return this.db
      .select({ bookId: wordOccurrences.bookId, wordCount: sql<number>`count(distinct ${wordOccurrences.wordId})`.mapWith(Number) })
      .from(wordOccurrences)
      .where(eq(wordOccurrences.userId, userId))
      .groupBy(wordOccurrences.bookId)
      .orderBy(desc(sql`count(distinct ${wordOccurrences.wordId})`))
      .limit(WORD_BOOKS_LISTED);
  }

  /** Every lemma the reader saved with the written forms met, one row per lemma, grouped in SQL. */
  async savedLemmas(userId: number): Promise<{ lemma: string; status: string; surfaces: string[] }[]> {
    const rows = await this.db
      .select({
        lemma: words.lemma,
        status: words.status,
        surfaces: sql<string[]>`coalesce(array_agg(distinct ${wordOccurrences.surface}) filter (where ${wordOccurrences.surface} is not null), '{}')`,
      })
      .from(words)
      .leftJoin(wordOccurrences, eq(wordOccurrences.wordId, words.id))
      .where(eq(words.userId, userId))
      .groupBy(words.id, words.lemma, words.status);
    return rows;
  }

  async activeSession(userId: number) {
    const [row] = await this.db
      .select()
      .from(wordSessions)
      .where(and(eq(wordSessions.userId, userId), isNull(wordSessions.endedAt)))
      .orderBy(desc(wordSessions.startedAt))
      .limit(1);
    return row ?? null;
  }

  /** Ends the lesson still open, then opens this one; a reader's starts take turns, so two taps never leave two open. */
  async startSession(userId: number, title: string) {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('word_sessions'), ${userId})`);
      await tx
        .update(wordSessions)
        .set({ endedAt: sql`now()` })
        .where(and(eq(wordSessions.userId, userId), isNull(wordSessions.endedAt)));
      const [row] = await tx.insert(wordSessions).values({ userId, title }).returning();
      return row!;
    });
  }

  async updateSession(userId: number, id: number, patch: { title?: string; end?: boolean }) {
    const [row] = await this.db
      .update(wordSessions)
      .set({ ...(patch.title !== undefined && { title: patch.title }), ...(patch.end && { endedAt: sql`coalesce(${wordSessions.endedAt}, now())` }) })
      .where(and(eq(wordSessions.userId, userId), eq(wordSessions.id, id)))
      .returning();
    return row ?? null;
  }

  async sessions(userId: number) {
    return this.db
      .select({
        id: wordSessions.id,
        title: wordSessions.title,
        startedAt: wordSessions.startedAt,
        endedAt: wordSessions.endedAt,
        wordCount:
          sql<number>`(select count(distinct ${wordOccurrences.wordId}) from ${wordOccurrences} where ${wordOccurrences.sessionId} = ${wordSessions.id})`.mapWith(
            Number,
          ),
      })
      .from(wordSessions)
      .where(eq(wordSessions.userId, userId))
      .orderBy(desc(wordSessions.startedAt))
      .limit(WORD_SESSIONS_LISTED);
  }

  async sessionWordCount(userId: number, id: number): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(distinct ${wordOccurrences.wordId})`.mapWith(Number) })
      .from(wordOccurrences)
      .where(and(eq(wordOccurrences.userId, userId), eq(wordOccurrences.sessionId, id)));
    return row?.count ?? 0;
  }

  async findSession(userId: number, id: number) {
    const [row] = await this.db
      .select()
      .from(wordSessions)
      .where(and(eq(wordSessions.userId, userId), eq(wordSessions.id, id)));
    return row ?? null;
  }

  /** The hash Anki last received for each of these words. */
  async ankiStates(userId: number, wordIds: readonly number[]): Promise<Map<number, string>> {
    if (wordIds.length === 0) return new Map();
    const rows = await this.db
      .select({ wordId: wordAnkiSync.wordId, hash: wordAnkiSync.pushedHash })
      .from(wordAnkiSync)
      .where(and(eq(wordAnkiSync.userId, userId), inArray(wordAnkiSync.wordId, [...wordIds])));
    return new Map(rows.map((row) => [row.wordId, row.hash]));
  }

  async recordAnkiSync(userId: number, wordId: number, noteId: number, hash: string): Promise<void> {
    await this.db
      .insert(wordAnkiSync)
      .values({ wordId, userId, ankiNoteId: noteId, pushedHash: hash })
      .onConflictDoUpdate({ target: wordAnkiSync.wordId, set: { ankiNoteId: noteId, pushedHash: hash, pushedAt: sql`now()` } });
  }
}
