/**
 * The read-along filters against a real Postgres: each state is the one the cards show this user,
 * so a counterpart in a library the user cannot open never makes a book paired, pairable or both.
 */
import { randomUUID } from 'crypto';

import { and, eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { Permission, type GroupRule } from '@bookorbit/types';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { BookQueryBuilder } from '../src/modules/book/book-query-builder.service';
import { ReadAloudMatchIndexRepository } from '../src/modules/read-aloud-pairs/read-aloud-match-index.repository';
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
  const userIds: number[] = [];
  let reader = 0;
  let plainUser = 0;
  let demoUser = 0;
  let superuser = 0;

  async function user(permissions: Permission[], isSuperuser = false) {
    const [row] = await db
      .insert(schema.users)
      .values({ username: `ras-${run}-${userIds.length}`, name: 'Read-along filter case', passwordHash: 'x', isSuperuser })
      .returning({ id: schema.users.id });
    userIds.push(row!.id);
    if (permissions.length)
      await db.insert(schema.userPermissions).values(permissions.map((permissionName) => ({ userId: row!.id, permissionName })));
    return row!.id;
  }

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

  async function matching(
    field: 'readAlongState' | 'mediaKinds',
    value: string,
    accessibleLibraryIds: number[],
    userId = reader,
    operator = 'includesAny',
  ): Promise<number[]> {
    const filter: GroupRule = { type: 'group', join: 'AND', rules: [{ type: 'rule', field, operator, value: [value] } as never] };
    const where = builder.buildWhere(filter, { accessibleLibraryIds, userId });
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
    reader = await user([Permission.LibraryGenerateReadAloud]);
    plainUser = await user([]);
    demoUser = await user([Permission.LibraryGenerateReadAloud, Permission.DemoRestricted]);
    superuser = await user([], true);
  });

  afterAll(async () => {
    if (previous === null) await db.delete(schema.appSettings).where(eq(schema.appSettings.key, READ_ALONG_BOOK_STATES_SETTING_KEY));
    else await db.update(schema.appSettings).set({ value: previous }).where(eq(schema.appSettings.key, READ_ALONG_BOOK_STATES_SETTING_KEY));
    if (bookIds.length) await db.delete(schema.books).where(inArray(schema.books.id, bookIds));
    if (libraryIds.length) await db.delete(schema.libraries).where(inArray(schema.libraries.id, libraryIds));
    if (userIds.length) await db.delete(schema.users).where(inArray(schema.users.id, userIds));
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

  it('gives every book no read-along state for someone without the read-along right', async () => {
    const open = await library();
    const audio = await book(open);
    const ebook = await book(open);
    const value = JSON.stringify({
      version: READ_ALONG_BOOK_STATES_VERSION,
      computedAt: new Date().toISOString(),
      pairs: [[audio, ebook, true]],
      suggestions: [],
      built: [audio],
    } satisfies ReadAlongBookStatesSnapshot);
    await db
      .insert(schema.appSettings)
      .values({ key: READ_ALONG_BOOK_STATES_SETTING_KEY, value })
      .onConflictDoUpdate({ target: schema.appSettings.key, set: { value } });

    const scope = [open.libraryId];
    expect(await matching('readAlongState', 'ready', scope)).toEqual([audio]);
    expect(await matching('readAlongState', 'ready', scope, plainUser)).toEqual([]);
    expect(await matching('readAlongState', 'paired', scope, plainUser)).toEqual([]);
    expect(await matching('readAlongState', 'ready', scope, plainUser, 'excludesAll')).toEqual([audio, ebook].sort((a, b) => a - b));
    expect(await matching('mediaKinds', 'both', scope, plainUser)).toEqual([]);
    expect(await matching('readAlongState', 'ready', scope, demoUser)).toEqual([]);
    expect(await matching('readAlongState', 'ready', scope, superuser)).toEqual([audio]);
  });

  async function epub(bookId: number, folder: { libraryId: number; folderId: number }, narrated: boolean) {
    const slug = randomUUID();
    await db.insert(schema.bookFiles).values({
      bookId,
      libraryFolderId: folder.folderId,
      absolutePath: `/e2e/${run}/${slug}.epub`,
      relPath: `${slug}.epub`,
      ino: BigInt(Math.floor(Math.random() * 1e12)),
      sizeBytes: 2048,
      format: 'EPUB',
      role: 'content',
      mediaOverlayAvailable: narrated,
    });
  }

  it('finds the records holding a narrated EPUB, among a few named books only when asked', async () => {
    const open = await library();
    const narrated = await book(open);
    const plain = await book(open);
    const otherNarrated = await book(open);
    await epub(narrated, open, true);
    await epub(plain, open, false);
    await epub(otherNarrated, open, true);
    const repository = new ReadAloudMatchIndexRepository(db as never);

    expect(await repository.findNarratedBookIds([narrated, plain])).toEqual([narrated]);
    expect(await repository.findNarratedBookIds([plain])).toEqual([]);
    expect(await repository.findNarratedBookIds([])).toEqual([]);
    const all = await repository.findNarratedBookIds();
    expect(all).toEqual(expect.arrayContaining([narrated, otherNarrated]));
    expect(all).not.toContain(plain);
  });

  it('matches nothing from a snapshot of the first version, whose sets meant something else', async () => {
    const open = await library();
    const audio = await book(open);
    const value = JSON.stringify({ version: 1, ready: [audio], paired: [audio], pairable: [], both: [], pairs: [], suggestions: [], ownEpub: [] });
    await db.update(schema.appSettings).set({ value }).where(eq(schema.appSettings.key, READ_ALONG_BOOK_STATES_SETTING_KEY));
    expect(await matching('readAlongState', 'ready', [open.libraryId])).toEqual([]);
  });
});
