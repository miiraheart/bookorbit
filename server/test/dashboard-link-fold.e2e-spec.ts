/**
 * Dashboard shelves against a real Postgres, with linked editions: a linked ebook and audiobook are
 * one card per shelf, chosen the way a library listing folds them, Continue Reading keeps the copy
 * being read, counts count works, and unlinked books are untouched. The unit tests mock the SQL.
 */
import { randomUUID } from 'crypto';

import { inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { EMPTY_CONTENT_FILTER_RULES } from '@bookorbit/types';
import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { DashboardRepository } from '../src/modules/dashboard/dashboard.repository';

type Db = NodePgDatabase<typeof schema>;
type Place = { libraryId: number; folderId: number };

describe('Dashboard shelves fold linked editions (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let repo: DashboardRepository;
  const run = randomUUID().slice(0, 8);
  const libraryIds: number[] = [];
  const userIds: number[] = [];
  let ebooks: Place;
  let audiobooks: Place;
  let ino = 880_000;

  async function library(name: string): Promise<Place> {
    const [row] = await db
      .insert(schema.libraries)
      .values({ name: `${name}-${run}` })
      .returning({ id: schema.libraries.id });
    const [folder] = await db
      .insert(schema.libraryFolders)
      .values({ libraryId: row.id, path: `/e2e/${run}/${name}` })
      .returning({ id: schema.libraryFolders.id });
    libraryIds.push(row.id);
    return { libraryId: row.id, folderId: folder.id };
  }

  /** A present book with one content file as its primary, added `minutesAgo` before now. */
  async function book(where: Place, format: string, title: string, minutesAgo: number): Promise<{ id: number; fileId: number }> {
    const addedAt = new Date(Date.now() - minutesAgo * 60_000);
    const slug = randomUUID();
    const [row] = await db
      .insert(schema.books)
      .values({ libraryId: where.libraryId, libraryFolderId: where.folderId, folderPath: `/e2e/${run}/${slug}`, status: 'present', addedAt })
      .returning({ id: schema.books.id });
    await db.insert(schema.bookMetadata).values({ bookId: row.id, title });
    ino += 1;
    const [file] = await db
      .insert(schema.bookFiles)
      .values({
        bookId: row.id,
        libraryFolderId: where.folderId,
        absolutePath: `/e2e/${run}/${slug}/${slug}.${format}`,
        relPath: `${slug}/${slug}.${format}`,
        ino: BigInt(ino),
        sizeBytes: 2048,
        format,
        role: 'content',
      })
      .returning({ id: schema.bookFiles.id });
    await db
      .update(schema.books)
      .set({ primaryFileId: file.id })
      .where(inArray(schema.books.id, [row.id]));
    return { id: row.id, fileId: file.id };
  }

  async function link(...bookIds: number[]): Promise<void> {
    const [group] = await db.insert(schema.bookLinkGroups).values({ leadBookId: bookIds[0] }).returning({ id: schema.bookLinkGroups.id });
    await db.insert(schema.bookLinks).values(bookIds.map((bookId) => ({ bookId, groupId: group.id })));
  }

  async function reader(): Promise<number> {
    const [row] = await db
      .insert(schema.users)
      .values({ username: `fold-${userIds.length}-${run}`, name: 'Fold', passwordHash: 'x' })
      .returning({ id: schema.users.id });
    userIds.push(row.id);
    return row.id;
  }

  async function reading(userId: number, fileId: number, percentage: number, minutesAgo: number): Promise<void> {
    await db
      .insert(schema.readingProgress)
      .values({ userId, bookFileId: fileId, percentage, lastReadAt: new Date(Date.now() - minutesAgo * 60_000) });
  }

  const both = () => [ebooks.libraryId, audiobooks.libraryId];

  beforeAll(async () => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    repo = new DashboardRepository(db as never);
    ebooks = await library('fold-ebooks');
    audiobooks = await library('fold-audiobooks');
  });

  afterAll(async () => {
    if (userIds.length) await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    if (libraryIds.length) await db.delete(schema.libraries).where(inArray(schema.libraries.id, libraryIds));
    await pool.end();
  });

  it('shows a linked ebook and audiobook once on Recently Added, as the library representative at the newest position', async () => {
    const user = await reader();
    const older = await book(ebooks, 'epub', 'Older', 30);
    const huntEbook = await book(ebooks, 'epub', 'The Great Hunt', 10);
    const huntAudio = await book(audiobooks, 'm4b', 'The Great Hunt', 20);
    const newest = await book(ebooks, 'epub', 'Newest', 1);
    await link(huntEbook.id, huntAudio.id);

    const ids = await repo.findRecentlyAddedBookIds(both(), user, 10);
    const mine = ids.filter((id) => [older.id, huntEbook.id, huntAudio.id, newest.id].includes(id));

    // Never opened: the audiobook stands for the work (the library rule), at the ebook's newer place.
    expect(mine).toEqual([newest.id, huntAudio.id, older.id]);
  });

  it('lets the edition this reader read last stand for the work, as the library does', async () => {
    const user = await reader();
    const ebook = await book(ebooks, 'epub', 'Read Ebook', 2);
    const audio = await book(audiobooks, 'm4b', 'Read Ebook', 3);
    await link(ebook.id, audio.id);
    await reading(user, ebook.fileId, 100, 5);

    const ids = await repo.findRecentlyAddedBookIds(both(), user, 50);

    expect(ids).toContain(ebook.id);
    expect(ids).not.toContain(audio.id);
  });

  it('keeps the copy being read on Continue Reading, once per work, and counts works', async () => {
    const user = await reader();
    const first = await book(ebooks, 'epub', 'Two Ebooks', 40);
    const second = await book(ebooks, 'pdf', 'Two Ebooks', 41);
    const solo = await book(ebooks, 'epub', 'Solo', 42);
    await link(first.id, second.id);
    await reading(user, first.fileId, 30, 60);
    await reading(user, second.fileId, 40, 5);
    await reading(user, solo.fileId, 10, 30);

    await expect(repo.findContinueReadingBookIds(both(), user, 10)).resolves.toEqual([second.id, solo.id]);
    await expect(repo.countContinueReadingBooks(both(), user)).resolves.toBe(2);
  });

  it('keeps the ebook being read on Continue Reading when only its audiobook is linked to it', async () => {
    const user = await reader();
    const ebook = await book(ebooks, 'epub', 'Half Read', 50);
    const audio = await book(audiobooks, 'm4b', 'Half Read', 51);
    await link(audio.id, ebook.id);
    await reading(user, ebook.fileId, 50, 1);

    await expect(repo.findContinueReadingBookIds(both(), user, 10)).resolves.toEqual([ebook.id]);
  });

  it('counts this month by work', async () => {
    const isolated = await library('fold-count');
    const a = await book(isolated, 'epub', 'Counted', 1);
    const b = await book(isolated, 'pdf', 'Counted', 2);
    await book(isolated, 'epub', 'Alone', 3);
    await link(a.id, b.id);

    await expect(repo.countBooksAddedThisMonth([isolated.libraryId])).resolves.toBe(2);
  });

  it('offers one edition of a linked work on the random shelf, and leaves unlinked books alone', async () => {
    const user = await reader();
    const isolated = await library('fold-random');
    const ebook = await book(isolated, 'epub', 'Random Work', 1);
    const audio = await book(isolated, 'm4b', 'Random Work', 2);
    const plain = await book(isolated, 'epub', 'Plain', 3);
    await link(ebook.id, audio.id);

    const ids = await repo.findRandomBookIds([isolated.libraryId], user, 10);

    expect(ids.sort((x, y) => x - y)).toEqual([ebook.id, plain.id].sort((x, y) => x - y));
  });

  it('draws the lowest visible edition on the random shelf when the lowest one is hidden from this reader', async () => {
    const user = await reader();
    const isolated = await library('fold-random-filtered');
    const hiddenEbook = await book(isolated, 'epub', 'Filtered Work', 1);
    const audio = await book(isolated, 'm4b', 'Filtered Work', 2);
    await link(hiddenEbook.id, audio.id);
    const [tag] = await db
      .insert(schema.tags)
      .values({ name: `hidden-${run}` })
      .returning({ id: schema.tags.id });
    await db.insert(schema.bookTags).values({ bookId: hiddenEbook.id, tagId: tag.id });
    const filters = { ...EMPTY_CONTENT_FILTER_RULES, excludeTagIds: [tag.id] };

    await expect(repo.findRandomBookIds([isolated.libraryId], user, 10, filters)).resolves.toEqual([audio.id]);
    await expect(repo.findRandomBookIds([isolated.libraryId], user, 10)).resolves.toEqual([hiddenEbook.id]);
    await db.delete(schema.tags).where(inArray(schema.tags.id, [tag.id]));
  });

  it('falls back to the other edition on the random shelf when the lowest one fails the shelf itself', async () => {
    const user = await reader();
    const isolated = await library('fold-random-eligible');
    const abandonedEbook = await book(isolated, 'epub', 'Status Work', 1);
    const audio = await book(isolated, 'm4b', 'Status Work', 2);
    await link(abandonedEbook.id, audio.id);
    await db.insert(schema.userBookStatus).values({ userId: user, bookId: abandonedEbook.id, status: 'abandoned' });

    const [series] = await db
      .insert(schema.bookSeries)
      .values({ name: `Saga ${run}`, normalizedName: `saga ${run} ${randomUUID()}` })
      .returning({ id: schema.bookSeries.id });
    const volumeOne = await book(isolated, 'epub', 'Saga One', 5);
    const volumeTwoEbook = await book(isolated, 'epub', 'Saga Two', 3);
    const volumeTwoAudio = await book(isolated, 'm4b', 'Saga Two', 4);
    await db
      .update(schema.bookMetadata)
      .set({ seriesId: series.id, seriesName: `Saga ${run}`, seriesIndex: '1' })
      .where(inArray(schema.bookMetadata.bookId, [volumeOne.id]));
    await db
      .update(schema.bookMetadata)
      .set({ seriesId: series.id, seriesName: `Saga ${run}`, seriesIndex: '2' })
      .where(inArray(schema.bookMetadata.bookId, [volumeTwoEbook.id]));
    await link(volumeTwoEbook.id, volumeTwoAudio.id);

    const ids = await repo.findRandomBookIds([isolated.libraryId], user, 10);

    expect(ids.sort((x, y) => x - y)).toEqual([audio.id, volumeOne.id, volumeTwoAudio.id].sort((x, y) => x - y));
  });

  it('lists unlinked books on Recently Added exactly as before', async () => {
    const user = await reader();
    const isolated = await library('fold-plain');
    const a = await book(isolated, 'epub', 'A', 3);
    const b = await book(isolated, 'm4b', 'B', 2);
    const c = await book(isolated, 'pdf', 'C', 1);

    await expect(repo.findRecentlyAddedBookIds([isolated.libraryId], user, 10)).resolves.toEqual([c.id, b.id, a.id]);
  });
});
