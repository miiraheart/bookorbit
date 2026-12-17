import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { ReadingAttemptOrigin, ReadStatus } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  bookFileTexts,
  companionPositions,
  readingAttempts,
  readingProgress,
  readingSessions,
  userBookStatus,
  type CompanionPositionRow,
} from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export interface CompanionReadStatus {
  status: ReadStatus;
  /**
   * The day the latest finished read ended, as the status keeps it. Unlike `updated_at` it moves
   * only when a read is finished, so a sync that rewrites the row does not reset her place.
   */
  finishedAt: Date | null;
  /** Where her latest read of the book came from; null when the status has no read behind it. */
  origin: ReadingAttemptOrigin | null;
}

/** Where her readers last left her in one file. */
export interface CompanionFileProgress {
  percentage: number;
  /** Written by the web reader, or converted from a Kobo span or a KOReader XPointer; null when no exact place is known. */
  cfi: string | null;
  textUpdatedAt: Date | null;
  /** The spine section the narration is in. */
  narrationSection: number | null;
  narrationUpdatedAt: Date | null;
}

export type CompanionOverride = { whole: true } | { whole: false; s: number };

function own(userId: number, bookId: number) {
  return and(eq(companionPositions.userId, userId), eq(companionPositions.bookId, bookId));
}

@Injectable()
export class CompanionPositionRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async position(userId: number, bookId: number): Promise<CompanionPositionRow | null> {
    const [row] = await this.db.select().from(companionPositions).where(own(userId, bookId)).limit(1);
    return row ?? null;
  }

  async readStatus(userId: number, bookId: number): Promise<CompanionReadStatus | null> {
    const [status] = await this.db
      .select({ status: userBookStatus.status, finishedAt: userBookStatus.finishedAt })
      .from(userBookStatus)
      .where(and(eq(userBookStatus.userId, userId), eq(userBookStatus.bookId, bookId)))
      .limit(1);
    if (!status) return null;
    const [attempt] = await this.db
      .select({ origin: readingAttempts.origin })
      .from(readingAttempts)
      .where(and(eq(readingAttempts.userId, userId), eq(readingAttempts.bookId, bookId), isNull(readingAttempts.deletedAt)))
      .orderBy(desc(readingAttempts.id))
      .limit(1);
    return { ...status, origin: attempt?.origin ?? null };
  }

  async progress(userId: number, fileId: number): Promise<CompanionFileProgress | null> {
    const [row] = await this.db
      .select({
        percentage: readingProgress.percentage,
        cfi: readingProgress.cfi,
        textUpdatedAt: readingProgress.textUpdatedAt,
        narrationSection: readingProgress.mediaOverlaySectionIndex,
        narrationUpdatedAt: readingProgress.narrationUpdatedAt,
      })
      .from(readingProgress)
      .where(and(eq(readingProgress.userId, userId), eq(readingProgress.bookFileId, fileId)))
      .limit(1);
    return row ?? null;
  }

  /** The story sections of a file's text, in reading order; empty until the file has been read. */
  async storySections(fileId: number): Promise<number[]> {
    const [row] = await this.db.select({ sections: bookFileTexts.sections }).from(bookFileTexts).where(eq(bookFileTexts.fileId, fileId)).limit(1);
    return (row?.sections ?? []).map((section) => section.s);
  }

  /** Seconds of reading logged on a file after a moment, or ever when it is null. */
  async readingSeconds(userId: number, fileId: number, since: Date | null): Promise<number> {
    const [row] = await this.db
      .select({ seconds: sql<number | null>`sum(${readingSessions.durationSeconds})` })
      .from(readingSessions)
      .where(and(eq(readingSessions.userId, userId), eq(readingSessions.bookFileId, fileId), since ? gt(readingSessions.endedAt, since) : undefined));
    return Number(row?.seconds ?? 0);
  }

  async setOverride(userId: number, bookId: number, override: CompanionOverride): Promise<void> {
    const values = { overrideS: override.whole ? null : override.s, overrideWhole: override.whole, overrideSetAt: new Date() };
    await this.upsert(userId, bookId, values);
  }

  async clearOverride(userId: number, bookId: number): Promise<void> {
    await this.db.update(companionPositions).set({ overrideS: null, overrideWhole: false, overrideSetAt: null }).where(own(userId, bookId));
  }

  /** Moves the confirmed place to `s`; a pending jump it reaches or passes is settled with it. */
  async confirm(userId: number, bookId: number, s: number): Promise<void> {
    await this.upsert(userId, bookId, { confirmedS: s, confirmedAt: new Date(), pendingJumpS: null });
  }

  async setPending(userId: number, bookId: number, s: number): Promise<void> {
    await this.upsert(userId, bookId, { pendingJumpS: s });
  }

  async refusePending(userId: number, bookId: number, s: number): Promise<void> {
    await this.db.update(companionPositions).set({ pendingJumpS: null, refusedJumpS: s }).where(own(userId, bookId));
  }

  private async upsert(userId: number, bookId: number, values: Partial<typeof companionPositions.$inferInsert>): Promise<void> {
    await this.db
      .insert(companionPositions)
      .values({ userId, bookId, ...values })
      .onConflictDoUpdate({ target: [companionPositions.userId, companionPositions.bookId], set: values });
  }
}
