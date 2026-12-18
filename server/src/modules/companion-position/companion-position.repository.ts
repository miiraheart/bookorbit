import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, isNull, sql, type AnyColumn } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { ReadingAttemptOrigin, ReadStatus, ReadStatusSource } from '@bookorbit/types';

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

export interface CompanionFileText {
  textKey: string;
  story: { s: number; chars: number }[];
}

type CompanionPlaceValues = Partial<Omit<typeof companionPositions.$inferInsert, 'userId' | 'bookId' | 'textKey'>>;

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
      .select({ status: userBookStatus.status })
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
    return { status: status.status, origin: attempt?.origin ?? null };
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

  /** A file's text key and story sections in reading order, with their lengths; null until the file has been read. */
  async fileText(fileId: number): Promise<CompanionFileText | null> {
    const [row] = await this.db
      .select({ textKey: bookFileTexts.textKey, sections: bookFileTexts.sections })
      .from(bookFileTexts)
      .where(eq(bookFileTexts.fileId, fileId))
      .limit(1);
    if (!row?.textKey) return null;
    return { textKey: row.textKey, story: row.sections.map((section) => ({ s: section.s, chars: section.chars })) };
  }

  /**
   * Seconds of reading logged on a file after a moment, or ever when it is null. A session that began
   * before the moment counts only for its part after it.
   */
  async readingSeconds(userId: number, fileId: number, since: Date | null): Promise<number> {
    const after = since
      ? sql<number>`least(${readingSessions.durationSeconds}, greatest(0, extract(epoch from ${readingSessions.endedAt} - greatest(${readingSessions.startedAt}, ${since}))))`
      : sql<number>`${readingSessions.durationSeconds}`;
    const [row] = await this.db
      .select({ seconds: sql<number | null>`sum(${after})` })
      .from(readingSessions)
      .where(and(eq(readingSessions.userId, userId), eq(readingSessions.bookFileId, fileId), since ? gt(readingSessions.endedAt, since) : undefined));
    return Number(row?.seconds ?? 0);
  }

  async setOverride(userId: number, bookId: number, textKey: string, override: CompanionOverride): Promise<void> {
    await this.write(userId, bookId, textKey, {
      overrideS: override.whole ? null : override.s,
      overrideWhole: override.whole,
      overrideSetAt: new Date(),
    });
  }

  /** Who last set her read status: herself ('manual') or her reading ('auto'); null when there is none. */
  async statusSource(userId: number, bookId: number): Promise<ReadStatusSource | null> {
    const [row] = await this.db
      .select({ source: userBookStatus.source })
      .from(userBookStatus)
      .where(and(eq(userBookStatus.userId, userId), eq(userBookStatus.bookId, bookId)))
      .limit(1);
    return row?.source ?? null;
  }

  async clearOverride(userId: number, bookId: number): Promise<void> {
    await this.db.update(companionPositions).set({ overrideS: null, overrideWhole: false, overrideSetAt: null }).where(own(userId, bookId));
  }

  /** Moves the confirmed place to `s`, settling any pending jump. */
  async confirm(userId: number, bookId: number, textKey: string, s: number): Promise<void> {
    await this.write(userId, bookId, textKey, { confirmedS: s, confirmedAt: new Date(), pendingJumpS: null });
  }

  async setPending(userId: number, bookId: number, textKey: string, s: number | null): Promise<void> {
    await this.write(userId, bookId, textKey, { pendingJumpS: s });
  }

  async refusePending(userId: number, bookId: number, textKey: string, s: number): Promise<void> {
    await this.write(userId, bookId, textKey, { pendingJumpS: null, refusedJumpS: s });
  }

  /**
   * Writes the place for one text. A row kept for another text of the book (another file became the
   * book's text) is reset: its section numbers mean nothing in this one.
   */
  private async write(userId: number, bookId: number, textKey: string, values: CompanionPlaceValues): Promise<void> {
    const sameText = sql`${companionPositions.textKey} = ${textKey}`;
    const keep = <T>(column: AnyColumn, fallback: T) => sql`case when ${sameText} then ${column} else ${fallback} end`;
    const kept = {
      overrideS: keep(companionPositions.overrideS, null),
      overrideWhole: keep(companionPositions.overrideWhole, false),
      overrideSetAt: keep(companionPositions.overrideSetAt, null),
      confirmedS: keep(companionPositions.confirmedS, null),
      confirmedAt: keep(companionPositions.confirmedAt, null),
      pendingJumpS: keep(companionPositions.pendingJumpS, null),
      refusedJumpS: keep(companionPositions.refusedJumpS, null),
    };
    await this.db
      .insert(companionPositions)
      .values({ userId, bookId, textKey, ...values })
      .onConflictDoUpdate({ target: [companionPositions.userId, companionPositions.bookId], set: { ...kept, ...values, textKey } });
  }
}
