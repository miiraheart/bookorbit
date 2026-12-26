import { randomUUID } from 'crypto';

import { and, eq } from 'drizzle-orm';

import { Permission } from '@bookorbit/types';
import type { BookSeriesIndexSuggestions, SeriesBooksPage, SeriesUnnumberedBooks, SetSeriesIndexesResult } from '@bookorbit/types';

import { normalizeMetadataTextKey } from '../src/common/utils/metadata-text-normalize.utils';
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

/**
 * A book's series position can be read from its title and folder and offered to an editor. Only the
 * books an editor may edit are offered, and a position is written only where none is set.
 */
describe('Series index suggestions (e2e)', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let ctx!: AuthorizationMatrixE2EContext;
  let shelf!: CreatedLibrary;
  let vault!: CreatedLibrary;
  let editor!: TestUserSession;
  let reader!: TestUserSession;
  let admin!: TestUserSession;

  let seriesId = 0;
  const bookIds = { first: 0, seventh: 0, companion: 0, tenthInVault: 0 };
  let inoSequence = 970_000;

  async function seedBook(library: CreatedLibrary, title: string, folderName: string, seriesIndex: string | null): Promise<number> {
    const [book] = await ctx.db
      .insert(schema.books)
      .values({
        libraryId: library.libraryId,
        libraryFolderId: library.libraryFolderId,
        folderPath: `${library.folderPath}/${folderName}`,
        status: 'present',
      })
      .returning({ id: schema.books.id });
    const bookId = book!.id;
    await ctx.db.insert(schema.bookMetadata).values({ bookId, title, seriesId, seriesName: 'The Wheel of Time', seriesIndex });
    inoSequence += 1;
    const [file] = await ctx.db
      .insert(schema.bookFiles)
      .values({
        bookId,
        libraryFolderId: library.libraryFolderId,
        absolutePath: `${library.folderPath}/${folderName}/${randomUUID()}.m4b`,
        relPath: `${folderName}/${randomUUID()}.m4b`,
        ino: BigInt(inoSequence),
        sizeBytes: 2048,
        format: 'm4b',
        role: 'content',
      })
      .returning({ id: schema.bookFiles.id });
    await ctx.db.update(schema.books).set({ primaryFileId: file!.id }).where(eq(schema.books.id, bookId));
    await ctx.db.insert(schema.bookSeriesMemberships).values({ bookId, seriesId, seriesIndex });
    return bookId;
  }

  async function get(token: string, url: string) {
    return ctx.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: authHeader(token) });
  }

  async function setIndexes(token: string, items: { bookId: number; seriesIndex: string }[]): Promise<SetSeriesIndexesResult> {
    const response = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/series/${seriesId}/members/index`,
      headers: authHeader(token),
      payload: { items },
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json() as SetSeriesIndexesResult;
  }

  async function membershipIndex(bookId: number): Promise<string | null | undefined> {
    const [row] = await ctx.db
      .select({ seriesIndex: schema.bookSeriesMemberships.seriesIndex })
      .from(schema.bookSeriesMemberships)
      .where(and(eq(schema.bookSeriesMemberships.bookId, bookId), eq(schema.bookSeriesMemberships.seriesId, seriesId)));
    return row?.seriesIndex;
  }

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
    shelf = await createLibraryWithFolder(ctx, { name: `series-index-shelf-${randomUUID()}` });
    vault = await createLibraryWithFolder(ctx, { name: `series-index-vault-${randomUUID()}` });

    editor = await createUserAndLogin(ctx, { permissions: [Permission.LibraryEditMetadata] });
    await grantLibraryAccess(ctx, editor.userId, shelf.libraryId, 'editor');
    reader = await createUserAndLogin(ctx);
    await grantLibraryAccess(ctx, reader.userId, shelf.libraryId, 'viewer');
    admin = await createUserAndLogin(ctx, { isSuperuser: true });

    const [series] = await ctx.db
      .insert(schema.bookSeries)
      // The real key: a position is saved through the metadata form path, which finds the series by name.
      .values({ name: 'The Wheel of Time', normalizedName: normalizeMetadataTextKey('The Wheel of Time')! })
      .returning({ id: schema.bookSeries.id });
    seriesId = series!.id;

    bookIds.first = await seedBook(shelf, 'The Eye of the World', '01 The Eye of the World', '1');
    bookIds.seventh = await seedBook(shelf, 'The Wheel of Time Book 7 - A Crown of Swords', '07 A Crown of Swords', null);
    bookIds.companion = await seedBook(shelf, 'The Wheel of Time - A Fire Within the Ways', '14b A Fire Within the Ways', null);
    bookIds.tenthInVault = await seedBook(vault, 'The Wheel of Time Book 10 - Crossroads of Twilight', '10 Crossroads of Twilight', null);
  });

  afterAll(async () => {
    await closeAuthorizationMatrixE2EContext(ctx);
  });

  it('offers an editor the position the title and folder carry', async () => {
    const response = await get(editor.accessToken, `/series/index-suggestions?bookId=${bookIds.seventh}`);

    expect(response.statusCode, response.body).toBe(200);
    expect((response.json() as BookSeriesIndexSuggestions).memberships).toEqual([
      {
        seriesId,
        seriesName: 'The Wheel of Time',
        singleVolumeName: false,
        suggestions: [{ value: '7', sources: ['title', 'folder'], evidence: 'Book 7' }],
      },
    ]);
  });

  it('refuses a reader and hides a book outside the libraries the editor may edit', async () => {
    expect((await get(reader.accessToken, `/series/index-suggestions?bookId=${bookIds.seventh}`)).statusCode).toBe(403);
    expect((await get(editor.accessToken, `/series/index-suggestions?bookId=${bookIds.tenthInVault}`)).statusCode).toBe(404);
  });

  it('lists the unnumbered books the editor may edit, and counts them on the series page', async () => {
    const response = await get(editor.accessToken, `/series/${seriesId}/unnumbered`);
    const list = response.json() as SeriesUnnumberedBooks;

    expect(response.statusCode, response.body).toBe(200);
    expect(list.total).toBe(2);
    expect(list.items.map((item) => [item.bookId, item.suggestions.map((suggestion) => suggestion.value)])).toEqual(
      expect.arrayContaining([
        [bookIds.seventh, ['7']],
        [bookIds.companion, []],
      ]),
    );

    const page = (await get(admin.accessToken, `/series/${seriesId}/books`)).json() as SeriesBooksPage;
    expect(page.seriesInfo.unnumberedCount).toBe(3);
  });

  it('writes a chosen position where none is set and never over one', async () => {
    await expect(
      setIndexes(editor.accessToken, [
        { bookId: bookIds.seventh, seriesIndex: '7' },
        { bookId: bookIds.tenthInVault, seriesIndex: '10' },
      ]),
    ).resolves.toEqual({ updated: [bookIds.seventh], conflicts: [bookIds.tenthInVault], locked: [], failed: [] });
    expect(await membershipIndex(bookIds.seventh)).toBe('7');
    expect(await membershipIndex(bookIds.tenthInVault)).toBeNull();
    const [metadata] = await ctx.db
      .select({ seriesIndex: schema.bookMetadata.seriesIndex })
      .from(schema.bookMetadata)
      .where(eq(schema.bookMetadata.bookId, bookIds.seventh));
    expect(metadata?.seriesIndex).toBe('7');

    await expect(setIndexes(editor.accessToken, [{ bookId: bookIds.seventh, seriesIndex: '8' }])).resolves.toMatchObject({
      conflicts: [bookIds.seventh],
    });
    expect(await membershipIndex(bookIds.seventh)).toBe('7');
  });

  it('refuses a position that is not a number', async () => {
    const response = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/series/${seriesId}/members/index`,
      headers: authHeader(editor.accessToken),
      payload: { items: [{ bookId: bookIds.companion, seriesIndex: '14b' }] },
    });

    expect(response.statusCode).toBe(400);
  });
});
