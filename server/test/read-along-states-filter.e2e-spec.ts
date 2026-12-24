/**
 * The read-along filters against a real Postgres: each state is the one the cards show this user,
 * so a counterpart in a library the user cannot open never makes a book paired, pairable or both.
 */
import { randomUUID } from 'crypto';

import { and, eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { GroupRule } from '@bookorbit/types';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { BookQueryBuilder } from '../src/modules/book/book-query-builder.service';
import {
  READ_ALONG_BOOK_STATES_SETTING_KEY,
  READ_ALONG_BOOK_STATES_VERSION,
  type ReadAlongBookStatesSnapshot,
} from '../src/modules/read-aloud-pairs/read-along-book-states.store';

type Db = NodePgDatabase<typeof schema>;

describe('Read-along state filters (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let builder: BookQueryBuilder;
  let previous: string | null = null;
  const run = randomUUID().slice(0, 8);
  const libraryIds: number[] = [];
  const bookIds: number[] = [];

  async function library() {
    const [row] = await db
      .insert(schema.libraries)
      .values({ name: `ras-${run}-${libraryIds.length}` })
      .returning({ id: schema.libraries.id });
    libraryIds.push(row!.id);
    const [folder] = await db
      .insert(schema.libraryFolders)
      .values({ libraryId: row!.id, path: `/e2e/${run}/${row!.id}` })
      .returning({ id: schema.libraryFolders.id });
    return { libraryId: row!.id, folderId: folder!.id };
  }

  async function book(where: { libraryId: number; folderId: number }) {
    const [row] = await db
      .insert(schema.books)
      .values({ libraryId: where.libraryId, libraryFolderId: where.folderId, folderPath: `/e2e/${run}/${randomUUID()}`, status: 'present' })
      .returning({ id: schema.books.id });
    bookIds.push(row!.id);
    return row!.id;
  }

  async function matching(field: 'readAlongState' | 'mediaKinds', value: string, accessibleLibraryIds: number[]): Promise<number[]> {
    const filter: GroupRule = { type: 'group', join: 'AND', rules: [{ type: 'rule', field, operator: 'includesAny', value: [value] } as never] };
    const where = builder.buildWhere(filter, { accessibleLibraryIds, userId: 1 });
    const rows = await db
      .select({ id: schema.books.id })
      .from(schema.books)
      .where(and(where, inArray(schema.books.id, bookIds)));
    return rows.map((row) => row.id).sort((a, b) => a - b);
  }

  beforeAll(async () => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    builder = new BookQueryBuilder(db as never, {} as never);
    const [stored] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, READ_ALONG_BOOK_STATES_SETTING_KEY));
    previous = stored?.value ?? null;
  });

  afterAll(async () => {
    if (previous === null) await db.delete(schema.appSettings).where(eq(schema.appSettings.key, READ_ALONG_BOOK_STATES_SETTING_KEY));
    else await db.update(schema.appSettings).set({ value: previous }).where(eq(schema.appSettings.key, READ_ALONG_BOOK_STATES_SETTING_KEY));
    if (bookIds.length) await db.delete(schema.books).where(inArray(schema.books.id, bookIds));
    if (libraryIds.length) await db.delete(schema.libraries).where(inArray(schema.libraries.id, libraryIds));
    await pool.end();
  });

  it('shows each book the state its card shows, never through a counterpart the user cannot open', async () => {
    const open = await library();
    const hidden = await library();
    const audio = await book(open);
    const ebook = await book(open);
    const hiddenAudio = await book(hidden);
    const ebookOfHidden = await book(open);
    const built = await book(open);
    const builtEbook = await book(open);
    const suggestedAudio = await book(open);
    const suggestedEbook = await book(open);
    const lonelyAudio = await book(open);
    const hiddenEbook = await book(hidden);

    const snapshot: ReadAlongBookStatesSnapshot = {
      version: READ_ALONG_BOOK_STATES_VERSION,
      computedAt: new Date().toISOString(),
      pairs: [
        [audio, ebook, true],
        [hiddenAudio, ebookOfHidden, true],
        [built, builtEbook, true],
      ],
      suggestions: [
        [suggestedAudio, suggestedEbook, true],
        [lonelyAudio, hiddenEbook, true],
      ],
      built: [built],
    };
    const value = JSON.stringify(snapshot);
    await db
      .insert(schema.appSettings)
      .values({ key: READ_ALONG_BOOK_STATES_SETTING_KEY, value })
      .onConflictDoUpdate({ target: schema.appSettings.key, set: { value } });

    const scope = [open.libraryId];
    expect(await matching('readAlongState', 'ready', scope)).toEqual([built]);
    expect(await matching('readAlongState', 'paired', scope)).toEqual([audio, ebook, builtEbook].sort((a, b) => a - b));
    expect(await matching('readAlongState', 'pairable', scope)).toEqual([suggestedAudio, suggestedEbook]);
    expect(await matching('mediaKinds', 'both', scope)).toEqual(
      [audio, ebook, built, builtEbook, suggestedAudio, suggestedEbook].sort((a, b) => a - b),
    );

    const everything = [open.libraryId, hidden.libraryId];
    expect(await matching('readAlongState', 'paired', everything)).toContain(ebookOfHidden);
    expect(await matching('readAlongState', 'pairable', everything)).toContain(lonelyAudio);
  });

  it('matches nothing from a snapshot of the first version, whose sets meant something else', async () => {
    const open = await library();
    const audio = await book(open);
    const ebook = await book(open);
    const suggestedAudio = await book(open);
    const suggestedEbook = await book(open);
    // Filled the way the current version would read it, so only the version check keeps these out.
    const value = JSON.stringify({
      version: 1,
      ready: [audio],
      paired: [audio],
      pairable: [],
      both: [],
      pairs: [[audio, ebook, true]],
      suggestions: [[suggestedAudio, suggestedEbook, true]],
      built: [audio],
      ownEpub: [],
    });
    await db
      .insert(schema.appSettings)
      .values({ key: READ_ALONG_BOOK_STATES_SETTING_KEY, value })
      .onConflictDoUpdate({ target: schema.appSettings.key, set: { value } });
    expect(await matching('readAlongState', 'ready', [open.libraryId])).toEqual([]);
    expect(await matching('readAlongState', 'paired', [open.libraryId])).toEqual([]);
    expect(await matching('readAlongState', 'pairable', [open.libraryId])).toEqual([]);
    expect(await matching('mediaKinds', 'both', [open.libraryId])).toEqual([]);
  });
});
