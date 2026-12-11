import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

const CALENDAR_CATEGORY = 'watches-calendar';

/** The calendar feed token, kept with the reader's preferences. */
@Injectable()
export class CalendarFeedRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async tokenOf(userId: number): Promise<string | null> {
    const [row] = await this.db
      .select({ data: schema.userPreferences.data })
      .from(schema.userPreferences)
      .where(and(eq(schema.userPreferences.userId, userId), eq(schema.userPreferences.category, CALENDAR_CATEGORY)));
    const token = (row?.data as { token?: unknown } | undefined)?.token;
    return typeof token === 'string' ? token : null;
  }

  async saveToken(userId: number, token: string): Promise<void> {
    const now = new Date();
    await this.db
      .insert(schema.userPreferences)
      .values({ userId, category: CALENDAR_CATEGORY, data: { token }, updatedAt: now })
      .onConflictDoUpdate({ target: [schema.userPreferences.userId, schema.userPreferences.category], set: { data: { token }, updatedAt: now } });
  }

  async userOf(token: string): Promise<number | null> {
    const [row] = await this.db
      .select({ userId: schema.userPreferences.userId })
      .from(schema.userPreferences)
      .where(and(eq(schema.userPreferences.category, CALENDAR_CATEGORY), sql`${schema.userPreferences.data}->>'token' = ${token}`));
    return row?.userId ?? null;
  }
}
