import { randomUUID } from 'crypto';

import { and, eq } from 'drizzle-orm';

import * as schema from '../src/db/schema';
import {
  authHeader,
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createLibraryWithFolder,
  createUserAndLogin,
  grantLibraryAccess,
  type AuthorizationMatrixE2EContext,
  type CreatedLibrary,
  type TestUserSession,
} from './e2e/authorization-matrix/authorization-matrix-harness';

const SCENARIO_TIMEOUT_MS = 60_000;

let inoSequence = 950_000;

async function seedBook(
  ctx: AuthorizationMatrixE2EContext,
  library: CreatedLibrary,
  seriesId: number,
  options: { title: string; seriesIndex: string | null; unit?: 'volume' | 'chapter' | null },
): Promise<number> {
  const slug = `${options.title.toLowerCase().replaceAll(' ', '-')}-${randomUUID()}`;
  const [book] = await ctx.db
    .insert(schema.books)
    .values({
      libraryId: library.libraryId,
      libraryFolderId: library.libraryFolderId,
      folderPath: `${library.folderPath}/${slug}`,
      status: 'present',
    })
    .returning({ id: schema.books.id });
  const bookId = book!.id;
  await ctx.db.insert(schema.bookMetadata).values({ bookId, title: options.title });
  inoSequence += 1;
  const [file] = await ctx.db
    .insert(schema.bookFiles)
    .values({
      bookId,
      libraryFolderId: library.libraryFolderId,
      absolutePath: `${library.folderPath}/${slug}/${slug}.epub`,
      relPath: `${slug}/${slug}.epub`,
      ino: BigInt(inoSequence),
      sizeBytes: 2048,
      format: 'epub',
      role: 'content',
    })
    .returning({ id: schema.bookFiles.id });
  await ctx.db.update(schema.books).set({ primaryFileId: file!.id }).where(eq(schema.books.id, bookId));
  await ctx.db.insert(schema.bookSeriesMemberships).values({ bookId, seriesId, seriesIndex: options.seriesIndex, seriesUnit: options.unit ?? null });
  return bookId;
}

/**
 * A reader's own order, against a real database: New Spring (book 0) read after book 10, which she
 * does not own, a chain behind it, a chapter numbered 0 that must stay put, an unnumbered book, two
 * spellings of book 2, and a second reader whose order is their own.
 */
describe('Series reading order (e2e)', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let ctx!: AuthorizationMatrixE2EContext;
  let reader!: TestUserSession;
  let other!: TestUserSession;
  let seriesId!: number;
  let hiddenSeriesId!: number;
  const ids: Record<string, number> = {};

  async function put(token: string, series: number, body: Record<string, unknown>) {
    return ctx.app.inject({ method: 'PUT', url: `/api/v1/series/${series}/reading-order`, headers: authHeader(token), payload: body });
  }

  async function order(token: string, direction: 'asc' | 'desc' = 'asc') {
    const response = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/series/${seriesId}/books?sort=readingOrder&order=${direction}&size=50`,
      headers: authHeader(token),
    });
    expect(response.statusCode).toBe(200);
    const page = response.json() as { items: { id: number }[]; seriesInfo: { readingOrder?: unknown } };
    const names = new Map(Object.entries(ids).map(([name, id]) => [id, name]));
    return { titles: page.items.map((item) => names.get(item.id)), readingOrder: page.seriesInfo.readingOrder };
  }

  async function next(token: string, bookId: number) {
    const response = await ctx.app.inject({ method: 'GET', url: `/api/v1/series/${seriesId}/books/${bookId}/next`, headers: authHeader(token) });
    expect(response.statusCode).toBe(200);
    return (response.json() as { next: { bookId: number } | null }).next?.bookId ?? null;
  }

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
    const library = await createLibraryWithFolder(ctx, { name: `reading-order-${randomUUID()}` });
    const hiddenLibrary = await createLibraryWithFolder(ctx, { name: `reading-order-hidden-${randomUUID()}` });
    reader = await createUserAndLogin(ctx);
    other = await createUserAndLogin(ctx);
    await grantLibraryAccess(ctx, reader.userId, library.libraryId);
    await grantLibraryAccess(ctx, other.userId, library.libraryId);

    const [series] = await ctx.db
      .insert(schema.bookSeries)
      .values({ name: 'The Wheel of Time', normalizedName: `the wheel of time ${randomUUID()}` })
      .returning({ id: schema.bookSeries.id });
    seriesId = series!.id;
    const [hidden] = await ctx.db
      .insert(schema.bookSeries)
      .values({ name: 'Elsewhere', normalizedName: `elsewhere ${randomUUID()}` })
      .returning({ id: schema.bookSeries.id });
    hiddenSeriesId = hidden!.id;

    ids.newSpring = await seedBook(ctx, library, seriesId, { title: 'New Spring', seriesIndex: '0' });
    ids.eye = await seedBook(ctx, library, seriesId, { title: 'The Eye of the World', seriesIndex: '1' });
    ids.hunt = await seedBook(ctx, library, seriesId, { title: 'The Great Hunt', seriesIndex: '2' });
    ids.huntAudio = await seedBook(ctx, library, seriesId, { title: 'The Great Hunt (audio)', seriesIndex: '02' });
    ids.knife = await seedBook(ctx, library, seriesId, { title: 'Knife of Dreams', seriesIndex: '11' });
    ids.storm = await seedBook(ctx, library, seriesId, { title: 'The Gathering Storm', seriesIndex: '12' });
    ids.chapter = await seedBook(ctx, library, seriesId, { title: 'Prologue chapter', seriesIndex: '0', unit: 'chapter' });
    ids.guide = await seedBook(ctx, library, seriesId, { title: 'The World of Robert Jordan', seriesIndex: null });
    await seedBook(ctx, hiddenLibrary, hiddenSeriesId, { title: 'Out of reach', seriesIndex: '1' });

    await ctx.db.insert(schema.userBookStatus).values([
      { userId: reader.userId, bookId: ids.eye, status: 'read' },
      { userId: reader.userId, bookId: ids.hunt, status: 'read' },
    ]);
  });

  afterAll(async () => {
    await closeAuthorizationMatrixE2EContext(ctx);
  });

  it('reads New Spring after book 10 for this reader, with book 10 not owned, chapters and unnumbered books left in place', async () => {
    expect((await put(reader.accessToken, seriesId, { position: '0', readAfter: '10' })).statusCode).toBe(200);

    const { titles, readingOrder } = await order(reader.accessToken);

    // Two spellings of book 2 sit together; series order breaks their tie on the text, so "02" comes first.
    expect(titles).toEqual(['eye', 'huntAudio', 'hunt', 'newSpring', 'knife', 'storm', 'chapter', 'guide']);
    expect(readingOrder).toMatchObject({
      moves: [{ position: '0', readAfter: '10' }],
      here: { position: '2' },
      next: { bookId: ids.newSpring, position: '0' },
    });
  });

  it('reverses that order when sorted descending', async () => {
    const { titles } = await order(reader.accessToken, 'desc');
    const volumes = titles.filter((title) => !['chapter', 'guide'].includes(title!));
    expect(volumes).toEqual(['storm', 'knife', 'newSpring', 'hunt', 'huntAudio', 'eye']);
  });

  it('hands the reader New Spring after book 2, and book 11 after New Spring', async () => {
    expect(await next(reader.accessToken, ids.huntAudio!)).toBe(ids.newSpring);
    expect(await next(reader.accessToken, ids.newSpring!)).toBe(ids.knife);
  });

  it('reads a chain to its end before the books after it, and a book moved first before all', async () => {
    expect((await put(reader.accessToken, seriesId, { position: '12', readAfter: '0' })).statusCode).toBe(200);
    expect((await order(reader.accessToken)).titles.slice(0, 6)).toEqual(['eye', 'huntAudio', 'hunt', 'newSpring', 'storm', 'knife']);

    expect((await put(reader.accessToken, seriesId, { position: '11', readAfter: 'first' })).statusCode).toBe(200);
    expect((await order(reader.accessToken)).titles[0]).toBe('knife');

    expect((await put(reader.accessToken, seriesId, { position: '11', readAfter: null })).statusCode).toBe(200);
    expect((await put(reader.accessToken, seriesId, { position: '12', readAfter: null })).statusCode).toBe(200);
  });

  it('refuses a move that would make a loop, and writes nothing', async () => {
    const response = await put(reader.accessToken, seriesId, { position: '10', readAfter: '0' });
    expect(response.statusCode).toBe(400);
    const rows = await ctx.db
      .select()
      .from(schema.seriesReadingOrder)
      .where(and(eq(schema.seriesReadingOrder.userId, reader.userId), eq(schema.seriesReadingOrder.position, '10')));
    expect(rows).toEqual([]);
  });

  it('keeps each reader’s order their own', async () => {
    expect((await order(other.accessToken)).titles.slice(0, 4)).toEqual(['newSpring', 'eye', 'huntAudio', 'hunt']);

    expect((await put(other.accessToken, seriesId, { position: '11', readAfter: 'first' })).statusCode).toBe(200);
    expect((await order(other.accessToken)).titles[0]).toBe('knife');
    expect((await order(reader.accessToken)).titles.slice(0, 4)).toEqual(['eye', 'huntAudio', 'hunt', 'newSpring']);
  });

  it('answers not found for a series the reader cannot see, and writes nothing', async () => {
    const response = await put(reader.accessToken, hiddenSeriesId, { position: '1', readAfter: 'first' });
    expect(response.statusCode).toBe(404);
    const rows = await ctx.db.select().from(schema.seriesReadingOrder).where(eq(schema.seriesReadingOrder.seriesId, hiddenSeriesId));
    expect(rows).toEqual([]);
  });
});
