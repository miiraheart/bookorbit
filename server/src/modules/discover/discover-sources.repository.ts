import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { DiscoverSourceSettings } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { appSettings } from '../../db/schema';
import { GOOGLE_BOOKS_KEY_SETTING } from './discover-google-books.config';
import { normalizeSources } from './discover-sources';

type Db = NodePgDatabase<typeof schema>;

/** The app setting holding which Discover sources are on, and their order. */
export const DISCOVER_SOURCES_SETTING = 'discover_sources';

/** Discover's source settings: one per instance, kept with the other app settings. */
@Injectable()
export class DiscoverSourcesRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async settings(): Promise<DiscoverSourceSettings> {
    const [row] = await this.db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, DISCOVER_SOURCES_SETTING)).limit(1);
    if (!row) return normalizeSources(null);
    try {
      return normalizeSources(JSON.parse(row.value));
    } catch {
      return normalizeSources(null);
    }
  }

  /** The Google Books key, read only by the refresh: no endpoint returns it. */
  async googleBooksKey(): Promise<string | null> {
    const [row] = await this.db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, GOOGLE_BOOKS_KEY_SETTING)).limit(1);
    return row?.value.trim() ? row.value.trim() : null;
  }

  async saveGoogleBooksKey(key: string): Promise<void> {
    const value = key.trim();
    await this.db
      .insert(appSettings)
      .values({ key: GOOGLE_BOOKS_KEY_SETTING, value })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
  }

  async save(settings: DiscoverSourceSettings): Promise<void> {
    const value = JSON.stringify(settings);
    await this.db
      .insert(appSettings)
      .values({ key: DISCOVER_SOURCES_SETTING, value })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
  }
}
