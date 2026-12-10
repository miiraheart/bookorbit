/**
 * The work matcher's SQL against a real Postgres: the candidate probe (ISBN, provider id, surname as
 * a whole word through `bookorbit_unaccent`, the per-surname cap), visibility and content filters
 * beside the `book_links` join, and the other queries the matching paths lean on. The unit tests
 * only see SQL text; these run it.
 */
import { randomUUID } from 'crypto';

import { eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { BookLinkRepository } from '../src/modules/book-link/book-link.repository';
import { BookRequestRepository } from '../src/modules/book-request/book-request.repository';
import { BookRequestDownloadRepository } from '../src/modules/book-request/fulfillment/book-request-download.repository';
import { workKeys, workProbe } from '../src/modules/work-match/work-match-keys';
import { WorkMatchRepository } from '../src/modules/work-match/work-match.repository';

type Db = NodePgDatabase<typeof schema>;

interface SeedBook {
  title: string;
  authors: string[];
  isbn13?: string;
  goodreadsId?: string;
  language?: string;
  format?: string;
  libraryId?: number;
}

describe('Work matcher queries (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let works: WorkMatchRepository;
  const run = randomUUID().slice(0, 8);
  const libraryIds: number[] = [];
  const authorIds = new Map<string, number>();
  let main: { libraryId: number; folderId: number };
  let downloads: { libraryId: number; folderId: number };
  let userId: number;

  async function library(name: string, linkNewBooksToExistingWorks = false) {
    const [row] = await db
      .insert(schema.libraries)
      .values({ name: `${name}-${run}`, linkNewBooksToExistingWorks })
      .returning({ id: schema.libraries.id });
    const [folder] = await db
      .insert(schema.libraryFolders)
      .values({ libraryId: row.id, path: `/e2e/${run}/${name}` })
      .returning({ id: schema.libraryFolders.id });
    libraryIds.push(row.id);
    return { libraryId: row.id, folderId: folder.id };
  }

  async function author(name: string): Promise<number> {
    const known = authorIds.get(name);
    if (known) return known;
    const [row] = await db.insert(schema.authors).values({ name }).returning({ id: schema.authors.id });
    authorIds.set(name, row.id);
    return row.id;
  }

  async function seed(book: SeedBook): Promise<number> {
    const where = book.libraryId === downloads.libraryId ? downloads : main;
    const folderPath = `/e2e/${run}/${randomUUID()}`;
    const [row] = await db
      .insert(schema.books)
      .values({ libraryId: where.libraryId, libraryFolderId: where.folderId, folderPath, status: 'present' })
      .returning({ id: schema.books.id });
    await db.insert(schema.bookMetadata).values({
      bookId: row.id,
      title: book.title,
      isbn13: book.isbn13 ?? null,
      goodreadsId: book.goodreadsId ?? null,
      language: book.language ?? 'en',
    });
    for (const [index, name] of book.authors.entries()) {
      await db.insert(schema.bookAuthors).values({ bookId: row.id, authorId: await author(name), displayOrder: index });
    }
    await db.insert(schema.bookFiles).values({
      bookId: row.id,
      libraryFolderId: where.folderId,
      absolutePath: `${folderPath}/book.${book.format ?? 'epub'}`,
      ino: BigInt(row.id),
      format: book.format ?? 'epub',
      role: 'content',
    });
    return row.id;
  }

  function probe(identity: Parameters<typeof workKeys>[0]) {
    return workProbe([workKeys(identity)]);
  }

  beforeAll(async () => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 2 }));
    db = drizzle(pool, { schema });
    works = new WorkMatchRepository(db as never);
    main = await library('main');
    downloads = await library('downloads', true);
    const [user] = await db
      .insert(schema.users)
      .values({ username: `wm-${run}`, name: 'Work Match', passwordHash: 'x' })
      .returning({ id: schema.users.id });
    userId = user.id;
  });

  afterAll(async () => {
    await db.delete(schema.users).where(inArray(schema.users.id, [userId]));
    if (libraryIds.length) await db.delete(schema.libraries).where(inArray(schema.libraries.id, libraryIds));
    if (authorIds.size) await db.delete(schema.authors).where(inArray(schema.authors.id, [...authorIds.values()]));
    await pool.end();
  });

  it('finds a book once by ISBN-13, ISBN-10 and provider id together, with its authors in order and its formats', async () => {
    const dune = await seed({
      title: `Dune ${run}`,
      authors: ['Frank Herbert', 'Kevin J. Anderson'],
      isbn13: '9780441172719',
      goodreadsId: `gr-${run}`,
    });

    const rows = await works.findCandidates(
      { isbn13s: ['9780441172719'], isbn10s: ['0441172717'], providerIds: new Map([['goodreadsId', [`gr-${run}`]]]), surnames: [] },
      null,
    );

    const found = rows.filter((row) => row.bookId === dune);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ authors: ['Frank Herbert', 'Kevin J. Anderson'], formats: ['epub'], language: 'en', linkGroupId: null });
  });

  it('counts the most content files a book holds in one format, so a set of tracks tells itself from a single file', async () => {
    const single = await seed({ title: `Braiding Sweetgrass ${run}`, authors: ['Robin Wall Kimmerer'] });
    const tracks = await seed({ title: `Braiding Sweetgrass ${run} - Part 01`, authors: ['Robin Wall Kimmerer'], format: 'mp3' });
    const file = (index: number, format: string, role: 'content' | 'cover') => ({
      bookId: tracks,
      libraryFolderId: main.folderId,
      absolutePath: `/e2e/${run}/tracks/${index}.${format}`,
      ino: BigInt(tracks * 100 + index),
      format,
      role,
    });
    await db
      .insert(schema.bookFiles)
      .values([
        ...Array.from({ length: 16 }, (_, index) => file(index + 2, 'MP3', 'content')),
        file(40, 'm4b', 'content'),
        file(41, 'jpg', 'cover'),
        file(42, 'jpg', 'cover'),
      ]);

    const rows = await works.findBooks([single, tracks], null);

    expect(Object.fromEntries(rows.map((row) => [row.bookId, row.fileCount]))).toEqual({ [single]: 1, [tracks]: 17 });
  });

  it('matches a surname as a whole word, accents aside, and never as part of a longer name', async () => {
    const zola = await seed({ title: `Germinal ${run}`, authors: ['Émile Zolà'] });
    const zolander = await seed({ title: `Other ${run}`, authors: ['Emile Zolander'] });

    const ids = (await works.findCandidates(probe({ title: 'Germinal', authors: ['Emile Zola'] }), null)).map((row) => row.bookId);

    expect(ids).toContain(zola);
    expect(ids).not.toContain(zolander);
  });

  it('brings in at most 200 books per surname, and still every ISBN hit beyond that', async () => {
    const ids: number[] = [];
    for (let index = 0; index < 205; index++) {
      ids.push(await seed({ title: `Capped ${index} ${run}`, authors: ['Prolific Capson'], ...(index === 204 ? { isbn13: '9781473570801' } : {}) }));
    }

    const bySurname = await works.findCandidates(probe({ title: 'Capped', authors: ['Prolific Capson'] }), null);
    expect(bySurname.filter((row) => ids.includes(row.bookId))).toHaveLength(200);

    const withIsbn = await works.findCandidates(probe({ title: 'Capped', authors: ['Prolific Capson'], isbns: ['9781473570801'] }), null);
    expect(withIsbn.map((row) => row.bookId)).toContain(ids[204]);
  });

  it('probes no surname too short for the trigram index', async () => {
    await seed({ title: `Short ${run}`, authors: ['Ann Li'] });

    expect(await works.findCandidates(probe({ title: 'Short', authors: ['Ann Li'] }), null)).toEqual([]);
  });

  it('keeps to the viewer libraries and content filters, with one row per linked book', async () => {
    const shown = await seed({ title: `Kindred ${run}`, authors: ['Octavia Butler'] });
    const hidden = await seed({ title: `Kindred ${run}`, authors: ['Octavia Butler'] });
    const elsewhere = await seed({ title: `Kindred ${run}`, authors: ['Octavia Butler'], libraryId: downloads.libraryId });
    const [tag] = await db
      .insert(schema.tags)
      .values({ name: `hidden-${run}` })
      .returning({ id: schema.tags.id });
    await db.insert(schema.bookTags).values({ bookId: hidden, tagId: tag.id });
    const [group] = await db.insert(schema.bookLinkGroups).values({ leadBookId: shown }).returning({ id: schema.bookLinkGroups.id });
    await db.insert(schema.bookLinks).values([
      { bookId: shown, groupId: group.id },
      { bookId: elsewhere, groupId: group.id },
    ]);
    const butler = probe({ title: 'Kindred', authors: ['Octavia Butler'] });

    const filtered = await works.findCandidates(butler, {
      libraryIds: [main.libraryId],
      contentFilters: { includeTagIds: [], excludeTagIds: [tag.id], includeGenreIds: [], excludeGenreIds: [] },
    });
    expect(filtered.map((row) => row.bookId).sort()).toEqual([shown]);
    expect(filtered[0].linkGroupId).toBe(group.id);

    const members = await works.findLinkMembers([group.id], null);
    expect(members.map((row) => row.bookId).sort((a, b) => a - b)).toEqual([shown, elsewhere].sort((a, b) => a - b));
    expect(await works.findLinkMembers([group.id], { libraryIds: [main.libraryId] })).toHaveLength(1);
  });

  it("tells download folders apart, and which download sits in a group with the owner's own copy", async () => {
    const links = new BookLinkRepository(db as never);
    const own = await seed({ title: `Grouped ${run}`, authors: ['Group Owner'] });
    const grouped = await seed({ title: `Grouped ${run}`, authors: ['Group Owner'], libraryId: downloads.libraryId });
    const alone = await seed({ title: `Alone ${run}`, authors: ['Group Owner'], libraryId: downloads.libraryId });
    const pair = await seed({ title: `Alone ${run}`, authors: ['Group Owner'], libraryId: downloads.libraryId });
    const gone = await seed({ title: `Gone ${run}`, authors: ['Group Owner'] });
    const orphan = await seed({ title: `Gone ${run}`, authors: ['Group Owner'], libraryId: downloads.libraryId });
    await db.update(schema.books).set({ status: 'missing' }).where(eq(schema.books.id, gone));
    const [withGone] = await db.insert(schema.bookLinkGroups).values({ leadBookId: gone }).returning({ id: schema.bookLinkGroups.id });
    const [withOwn] = await db.insert(schema.bookLinkGroups).values({ leadBookId: own }).returning({ id: schema.bookLinkGroups.id });
    const [downloadsOnly] = await db.insert(schema.bookLinkGroups).values({ leadBookId: alone }).returning({ id: schema.bookLinkGroups.id });
    await db.insert(schema.bookLinks).values([
      { bookId: own, groupId: withOwn.id },
      { bookId: grouped, groupId: withOwn.id },
      { bookId: alone, groupId: downloadsOnly.id },
      { bookId: pair, groupId: downloadsOnly.id },
      { bookId: gone, groupId: withGone.id },
      { bookId: orphan, groupId: withGone.id },
    ]);

    expect(await links.findLibrariesLinkingNewBooks([main.libraryId, downloads.libraryId])).toEqual(new Set([downloads.libraryId]));
    expect(await links.findBooksGroupedWithOwnLibraries([grouped, alone, pair, own, orphan])).toEqual(new Set([grouped, own]));
  });

  it("reads a shelf book's ISBNs, language and authors in order for a request made from it", async () => {
    const book = await seed({ title: `Good Omens ${run}`, authors: ['Terry Pratchett', 'Neil Gaiman'], isbn13: '9780060853983', language: 'en-US' });

    await expect(new BookRequestRepository(db as never).findBookIdentity(book)).resolves.toEqual({
      isbn13: '9780060853983',
      isbn10: null,
      authors: ['Terry Pratchett', 'Neil Gaiman'],
      language: 'en-US',
    });
  });

  it('counts automated attempts without the releases the client held broken, attempts with no code included', async () => {
    const [request] = await db
      .insert(schema.bookRequests)
      .values({ userId, mediaKind: 'audiobook', title: `Budget ${run}`, dedupeKey: `budget-${run}` })
      .returning({ id: schema.bookRequests.id });
    const attempt = { requestId: request.id, source: 'magnet', releaseTitle: 'r', automated: true, status: 'failed' };
    await db.insert(schema.bookRequestDownloads).values([
      { ...attempt, failureCode: null },
      { ...attempt, failureCode: 'held_broken' },
      { ...attempt, failureCode: 'held_broken' },
      { ...attempt, failureCode: 'removed' },
      { ...attempt, automated: false, failureCode: null },
    ]);

    await expect(new BookRequestDownloadRepository(db as never).countAutomatedForRequest(request.id)).resolves.toBe(2);
  });
});
