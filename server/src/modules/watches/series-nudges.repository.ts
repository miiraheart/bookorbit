import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { seriesFollowPrompts } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

/** Finished books, follow prompts, and the readers a weekly digest goes to. */
@Injectable()
export class SeriesNudgesRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Books marked read since `since`, with each series they belong to. */
  async finishedSince(since: Date): Promise<{ userId: number; bookId: number; seriesId: number }[]> {
    return this.db
      .select({ userId: schema.userBookStatus.userId, bookId: schema.userBookStatus.bookId, seriesId: schema.bookSeriesMemberships.seriesId })
      .from(schema.userBookStatus)
      .innerJoin(schema.bookSeriesMemberships, eq(schema.bookSeriesMemberships.bookId, schema.userBookStatus.bookId))
      .where(and(eq(schema.userBookStatus.status, 'read'), gte(schema.userBookStatus.updatedAt, since)))
      .orderBy(schema.userBookStatus.updatedAt);
  }

  /** Asked once per finished book: true when this is the first time. */
  async ask(userId: number, seriesId: number, bookId: number): Promise<boolean> {
    const inserted = await this.db
      .insert(seriesFollowPrompts)
      .values({ userId, seriesId, bookId })
      .onConflictDoNothing()
      .returning({ id: seriesFollowPrompts.id });
    return inserted.length > 0;
  }

  async hasOpenPrompt(userId: number, seriesId: number): Promise<boolean> {
    const [row] = await this.db
      .select({ id: seriesFollowPrompts.id })
      .from(seriesFollowPrompts)
      .where(and(eq(seriesFollowPrompts.userId, userId), eq(seriesFollowPrompts.seriesId, seriesId), eq(seriesFollowPrompts.status, 'asked')))
      .limit(1);
    return !!row;
  }

  open(userId: number) {
    return this.db
      .select({
        id: seriesFollowPrompts.id,
        seriesId: seriesFollowPrompts.seriesId,
        seriesName: schema.bookSeries.name,
        bookId: seriesFollowPrompts.bookId,
        bookTitle: schema.bookMetadata.title,
        createdAt: seriesFollowPrompts.createdAt,
      })
      .from(seriesFollowPrompts)
      .innerJoin(schema.bookSeries, eq(schema.bookSeries.id, seriesFollowPrompts.seriesId))
      .leftJoin(schema.bookMetadata, eq(schema.bookMetadata.bookId, seriesFollowPrompts.bookId))
      .where(and(eq(seriesFollowPrompts.userId, userId), eq(seriesFollowPrompts.status, 'asked')))
      .orderBy(desc(seriesFollowPrompts.createdAt))
      .limit(20);
  }

  async answer(userId: number, promptIds: number[] | 'series', status: 'declined' | 'followed', seriesId?: number): Promise<number> {
    const rows = await this.db
      .update(seriesFollowPrompts)
      .set({ status, answeredAt: new Date() })
      .where(
        and(
          eq(seriesFollowPrompts.userId, userId),
          eq(seriesFollowPrompts.status, 'asked'),
          promptIds === 'series' ? eq(seriesFollowPrompts.seriesId, seriesId!) : inArray(seriesFollowPrompts.id, promptIds.length ? promptIds : [-1]),
        ),
      )
      .returning({ id: seriesFollowPrompts.id });
    return rows.length;
  }

  async activeUserIds(): Promise<number[]> {
    const rows = await this.db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.active, true));
    return rows.map((row) => row.id);
  }

  /**
   * Volumes first seen since `since`, per series, leaving out the ones written when the series was
   * first catalogued: those are not news, only the catalogue arriving.
   */
  async newVolumes(since: Date): Promise<Map<number, { title: string; label: string | null }[]>> {
    const rows = await this.db
      .select({ seriesId: schema.seriesVolumes.seriesId, title: schema.seriesVolumes.title, label: schema.seriesVolumes.label })
      .from(schema.seriesVolumes)
      .where(
        and(
          gte(schema.seriesVolumes.createdAt, since),
          sql`${schema.seriesVolumes.hidden} = false`,
          sql`${schema.seriesVolumes.kind} in ('main', 'novella')`,
          sql`${schema.seriesVolumes.createdAt} > (SELECT min(v2.created_at) FROM series_volumes v2 WHERE v2.series_id = ${schema.seriesVolumes.seriesId}) + interval '1 hour'`,
        ),
      );
    const out = new Map<number, { title: string; label: string | null }[]>();
    for (const row of rows) out.set(row.seriesId, [...(out.get(row.seriesId) ?? []), { title: row.title, label: row.label }]);
    return out;
  }
}
