import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, gte, inArray, ne, not, notInArray, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { BOOK_COMPLETION_TERMINAL_STATES, READ_ALOUD_ACTIVE_JOB_STATUSES } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { bookCompletions } from '../../db/schema';
import type { RequestSnapshot } from './completion-steps';

type Db = NodePgDatabase<typeof schema>;

export type CompletionRow = typeof bookCompletions.$inferSelect;
export type NewCompletionRow = typeof bookCompletions.$inferInsert;

/**
 * The completion's read-along job still runs, waits for review, or ended well: such a completion is
 * followed past a month, so it reaches ready (or the job's own end) instead of being given up. The
 * uuid is read as text: the column holding it is text.
 */
const FOLLOWED_JOB_STATUSES = [...READ_ALOUD_ACTIVE_JOB_STATUSES, 'completed', 'completed_with_warnings'];

function jobFollowed(): SQL {
  return sql`exists (select 1 from ${schema.readAloudJobs} j where j.id::text = ${bookCompletions.readAlongJobId} and j.status in (${sql.join(
    FOLLOWED_JOB_STATUSES.map((status) => sql`${status}`),
    sql`, `,
  )}))`;
}

@Injectable()
export class BookCompletionRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async create(row: NewCompletionRow): Promise<number> {
    const [created] = await this.db.insert(bookCompletions).values(row).returning({ id: bookCompletions.id });
    return created.id;
  }

  /**
   * Every "complete" not yet ready, from the last month. One that stopped is looked at again too:
   * a request retried, or editions a person linked by hand, carry it on from where it stopped.
   * Older ones not yet finished are still followed while their read-along job runs, waits for
   * review or ended well, the same rule `expireStale` spares them by. Newest ask first, so when two
   * ask for one audiobook in the same pass the later one pairs and the earlier one stops.
   */
  findOpen(): Promise<CompletionRow[]> {
    return this.db
      .select()
      .from(bookCompletions)
      .where(
        and(
          ne(bookCompletions.state, 'ready'),
          or(
            gt(bookCompletions.createdAt, sql`now() - interval '30 days'`),
            and(notInArray(bookCompletions.state, [...BOOK_COMPLETION_TERMINAL_STATES]), jobFollowed()),
          ),
        ),
      )
      .orderBy(desc(bookCompletions.createdAt), desc(bookCompletions.id));
  }

  /**
   * Ends every "complete" that is still under way a month after it was asked for, the age past
   * which `findOpen` no longer looks at it, so none is left showing as under way forever. One whose
   * read-along job still runs, waits for review or ended well is left for `findOpen` to settle.
   */
  async expireStale(reason: string): Promise<number[]> {
    const rows = await this.db
      .update(bookCompletions)
      .set({ state: 'failed', reason, updatedAt: new Date() })
      .where(
        and(
          notInArray(bookCompletions.state, [...BOOK_COMPLETION_TERMINAL_STATES]),
          sql`${bookCompletions.createdAt} <= now() - interval '30 days'`,
          not(jobFollowed()),
        ),
      )
      .returning({ id: bookCompletions.id });
    return rows.map((row) => row.id);
  }

  async findById(id: number): Promise<CompletionRow | null> {
    const [row] = await this.db.select().from(bookCompletions).where(eq(bookCompletions.id, id));
    return row ?? null;
  }

  /** A user's newest "complete"s, open ones first. */
  findRecent(userId: number, limit: number): Promise<CompletionRow[]> {
    return this.db
      .select()
      .from(bookCompletions)
      .where(eq(bookCompletions.userId, userId))
      .orderBy(sql`case when ${bookCompletions.state} in ('ready', 'attention', 'failed') then 1 else 0 end`, desc(bookCompletions.updatedAt))
      .limit(limit);
  }

  /**
   * A user's "complete" still under way for this same pair, so asking twice tracks it once. Each half
   * the new ask names must agree with the row's half (same request or same book, or one side not
   * known yet), and at least one half must match: a row that shares one book with another pair is
   * not this one.
   */
  async findOpenMatching(userId: number, halves: { ebook: CompletionHalfIds; audiobook: CompletionHalfIds }): Promise<CompletionRow | null> {
    const ebook = halfMatch(bookCompletions.ebookRequestId, landedBook(bookCompletions.ebookBookId, bookCompletions.ebookRequestId), halves.ebook);
    const audiobook = halfMatch(
      bookCompletions.audiobookRequestId,
      landedBook(bookCompletions.audiobookBookId, bookCompletions.audiobookRequestId),
      halves.audiobook,
    );
    const anySame = [ebook.same, audiobook.same].filter((condition): condition is SQL => condition !== undefined);
    if (anySame.length === 0) return null;
    const [row] = await this.db
      .select()
      .from(bookCompletions)
      .where(
        and(
          eq(bookCompletions.userId, userId),
          or(...anySame),
          ebook.compatible,
          audiobook.compatible,
          notInArray(bookCompletions.state, [...BOOK_COMPLETION_TERMINAL_STATES]),
        ),
      )
      .orderBy(desc(bookCompletions.id))
      .limit(1);
    return row ?? null;
  }

  async update(id: number, patch: Partial<NewCompletionRow>): Promise<void> {
    await this.db
      .update(bookCompletions)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(bookCompletions.id, id));
  }

  async findRequests(requestIds: number[]): Promise<Map<number, RequestSnapshot>> {
    if (requestIds.length === 0) return new Map();
    const rows = await this.db
      .select({
        id: schema.bookRequests.id,
        status: schema.bookRequests.status,
        matchedBookId: schema.bookRequests.matchedBookId,
        failureCode: schema.bookRequests.failureCode,
      })
      .from(schema.bookRequests)
      .where(inArray(schema.bookRequests.id, requestIds));
    return new Map(rows.map(({ id, ...snapshot }) => [id, snapshot]));
  }

  async bookExists(bookId: number): Promise<boolean> {
    const [row] = await this.db.select({ id: schema.books.id }).from(schema.books).where(eq(schema.books.id, bookId)).limit(1);
    return row !== undefined;
  }

  /** Whether two books are editions of one work: members of the same link group. */
  async areLinked(firstBookId: number, secondBookId: number): Promise<boolean> {
    const result = await this.db.execute<{ linked: boolean }>(sql`
      SELECT EXISTS (
        SELECT 1 FROM ${schema.bookLinks} a
        INNER JOIN ${schema.bookLinks} b ON b.group_id = a.group_id
        WHERE a.book_id = ${firstBookId} AND b.book_id = ${secondBookId}
      ) AS linked
    `);
    return result.rows[0]?.linked === true;
  }

  /** The ebook's plain EPUB, the one a read-along is made from. */
  async findPlainEpubFileId(bookId: number): Promise<number | null> {
    const [row] = await this.db
      .select({ id: schema.bookFiles.id })
      .from(schema.bookFiles)
      .where(
        and(
          eq(schema.bookFiles.bookId, bookId),
          eq(schema.bookFiles.role, 'content'),
          sql`lower(${schema.bookFiles.format}) = 'epub'`,
          eq(schema.bookFiles.mediaOverlayAvailable, false),
        ),
      )
      .orderBy(schema.bookFiles.id)
      .limit(1);
    return row?.id ?? null;
  }

  /** The newest read-along job for the audiobook started since `since`: an older one is another story. */
  /** The newest job on the audiobook since then that reads this EPUB: one made from another EPUB is no proof of this request. */
  async findLatestJob(audiobookBookId: number, since: Date, epubFileId: number): Promise<{ id: string; status: string } | null> {
    const [row] = await this.db
      .select({ id: schema.readAloudJobs.id, status: schema.readAloudJobs.status })
      .from(schema.readAloudJobs)
      .where(
        and(
          eq(schema.readAloudJobs.bookId, audiobookBookId),
          gte(schema.readAloudJobs.createdAt, since),
          sql`${schema.readAloudJobs.input} ->> 'epubFileId' = ${String(epubFileId)}`,
        ),
      )
      .orderBy(desc(schema.readAloudJobs.createdAt))
      .limit(1);
    return row ?? null;
  }

  async findJobStatuses(jobIds: string[]): Promise<Map<string, string>> {
    if (jobIds.length === 0) return new Map();
    const rows = await this.db
      .select({ id: schema.readAloudJobs.id, status: schema.readAloudJobs.status })
      .from(schema.readAloudJobs)
      .where(inArray(schema.readAloudJobs.id, jobIds));
    return new Map(rows.map((row) => [row.id, row.status]));
  }
}

export interface CompletionHalfIds {
  requestId: number | null;
  bookId: number | null;
}

/** The half's book: the row's own, else the book its request landed as, before the row has taken it. */
function landedBook(bookColumn: AnyPgColumn, requestColumn: AnyPgColumn): SQL {
  return sql`coalesce(${bookColumn}, (select r.matched_book_id from book_requests r where r.id = ${requestColumn} and r.status = 'available'))`;
}

/**
 * For one half: whether the row's half is this one, and whether it could be: this one, or, for an ask
 * that names a book only, a half whose book is not known yet because its request is still under way.
 * A half left with neither (a request or book deleted since) or whose request ended matches nothing.
 */
function halfMatch(requestColumn: AnyPgColumn, book: SQL, half: CompletionHalfIds): { same?: SQL; compatible?: SQL } {
  const same = or(
    half.requestId !== null ? eq(requestColumn, half.requestId) : undefined,
    half.bookId !== null ? sql`${book} = ${half.bookId}` : undefined,
  );
  if (!same) return {};
  if (half.requestId !== null) return { same, compatible: same };
  const underWay = sql`exists (select 1 from book_requests r where r.id = ${requestColumn} and r.status not in ('failed', 'cancelled', 'rejected'))`;
  return { same, compatible: or(same, and(sql`${book} is null`, underWay)) };
}
