import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DEFAULT_SERIES_SETTINGS, type SeriesSettings } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

const CATEGORY = 'series';

/** Reads a stored settings object, keeping only the values that make sense. */
export function parseSeriesSettings(data: unknown): SeriesSettings {
  const raw = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const int = (value: unknown, min: number, max: number, fallback: number) =>
    Number.isInteger(value) && (value as number) >= min && (value as number) <= max ? (value as number) : fallback;
  return {
    stalledDays: int(raw.stalledDays, 7, 3650, DEFAULT_SERIES_SETTINGS.stalledDays),
    digestEnabled: typeof raw.digestEnabled === 'boolean' ? raw.digestEnabled : DEFAULT_SERIES_SETTINGS.digestEnabled,
    digestDay: int(raw.digestDay, 0, 6, DEFAULT_SERIES_SETTINGS.digestDay),
    digestHour: int(raw.digestHour, 0, 23, DEFAULT_SERIES_SETTINGS.digestHour),
  };
}

/** The reader's series settings, kept with her other preferences. */
@Injectable()
export class SeriesSettingsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async get(userId: number): Promise<SeriesSettings> {
    const [row] = await this.db
      .select({ data: schema.userPreferences.data })
      .from(schema.userPreferences)
      .where(and(eq(schema.userPreferences.userId, userId), eq(schema.userPreferences.category, CATEGORY)));
    return parseSeriesSettings(row?.data);
  }

  async getMany(userIds: number[]): Promise<Map<number, SeriesSettings>> {
    const rows = userIds.length
      ? await this.db
          .select({ userId: schema.userPreferences.userId, data: schema.userPreferences.data })
          .from(schema.userPreferences)
          .where(and(inArray(schema.userPreferences.userId, userIds), eq(schema.userPreferences.category, CATEGORY)))
      : [];
    const stored = new Map(rows.map((row) => [row.userId, row.data]));
    return new Map(userIds.map((id) => [id, parseSeriesSettings(stored.get(id))]));
  }

  async save(userId: number, settings: SeriesSettings): Promise<void> {
    const now = new Date();
    const data = { ...settings };
    await this.db
      .insert(schema.userPreferences)
      .values({ userId, category: CATEGORY, data, updatedAt: now })
      .onConflictDoUpdate({ target: [schema.userPreferences.userId, schema.userPreferences.category], set: { data, updatedAt: now } });
  }
}
