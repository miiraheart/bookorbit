import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { parseReadAlongBookStates, READ_ALONG_BOOK_STATES_SETTING_KEY, type ReadAlongBookStatesSnapshot } from './read-along-book-states.store';

type Db = NodePgDatabase<typeof schema>;

@Injectable()
export class ReadAlongBookStatesRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async read(): Promise<ReadAlongBookStatesSnapshot | null> {
    const row = await this.db.query.appSettings.findFirst({ where: eq(schema.appSettings.key, READ_ALONG_BOOK_STATES_SETTING_KEY) });
    return parseReadAlongBookStates(row?.value);
  }

  async write(snapshot: ReadAlongBookStatesSnapshot): Promise<void> {
    const value = JSON.stringify(snapshot);
    await this.db
      .insert(schema.appSettings)
      .values({ key: READ_ALONG_BOOK_STATES_SETTING_KEY, value })
      .onConflictDoUpdate({ target: schema.appSettings.key, set: { value } });
  }
}
