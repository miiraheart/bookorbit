import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { ReadingAttemptOrigin, ReadStatus, ReadStatusSource } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { bookFiles, bookMetadata, companionPositions, readingAttempts, userBookStatus, type CompanionPositionRow } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export interface CompanionReadStatus {
  status: ReadStatus;
  /** Where her latest read of the book came from; null when the status has no read behind it. */
  origin: ReadingAttemptOrigin | null;
}

export type CompanionOverride = { whole: true } | { whole: false; s: number };

@Injectable()
export class StoryCompanionRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async position(userId: number, bookId: number): Promise<CompanionPositionRow | null> {
    const [row] = await this.db
      .select()
      .from(companionPositions)
      .where(and(eq(companionPositions.userId, userId), eq(companionPositions.bookId, bookId)))
      .limit(1);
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

  async setOverride(userId: number, bookId: number, textKey: string, override: CompanionOverride): Promise<void> {
    const values = { textKey, overrideS: override.whole ? null : override.s, overrideWhole: override.whole, overrideSetAt: new Date() };
    await this.db
      .insert(companionPositions)
      .values({ userId, bookId, ...values })
      .onConflictDoUpdate({ target: [companionPositions.userId, companionPositions.bookId], set: values });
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
    await this.db.delete(companionPositions).where(and(eq(companionPositions.userId, userId), eq(companionPositions.bookId, bookId)));
  }

  async bookTitle(bookId: number): Promise<string | null> {
    const [row] = await this.db.select({ title: bookMetadata.title }).from(bookMetadata).where(eq(bookMetadata.bookId, bookId)).limit(1);
    return row?.title ?? null;
  }

  /** The formats of a book's content files. */
  async contentFormats(bookId: number): Promise<string[]> {
    const rows = await this.db
      .select({ format: bookFiles.format })
      .from(bookFiles)
      .where(and(eq(bookFiles.bookId, bookId), eq(bookFiles.role, 'content')));
    return rows.flatMap((row) => (row.format ? [row.format] : []));
  }
}
