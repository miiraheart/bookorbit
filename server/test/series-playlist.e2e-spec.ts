/**
 * "Add series to playlist" across the two features, through HTTP as the series page does it: the
 * timeline names the owned books in reading order and the missing volumes, and the playlist keeps
 * them in that order, the missing ones as wanted rows. Skipped where the server has no playlists
 * (the series branch alone); it runs on the branch where both are merged.
 */
import { randomUUID } from 'crypto';

import { inArray } from 'drizzle-orm';

import * as schema from '../src/db/schema';
import { closeE2EContext, createE2EContext, seedLibrary, type E2EContext } from './e2e/app-harness';

describe('Series to playlist (e2e)', { timeout: 120_000 }, () => {
  let ctx: E2EContext;
  let playlists = false;
  const run = randomUUID().slice(0, 8);
  let seriesId = 0;
  let libraryId = 0;
  let folderId = 0;

  function inject(method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) {
    return ctx.app.inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${ctx.adminToken}` },
      ...(payload === undefined ? {} : { payload }),
    });
  }

  beforeAll(async () => {
    ctx = await createE2EContext({ isolateAppData: true });
    playlists = (await inject('GET', '/playlists')).statusCode === 200;
    const library = await seedLibrary(ctx.db, { name: `playlist-series-${run}`, rootPath: `/e2e/${run}`, mode: 'book_per_folder' });
    libraryId = library.libraryId;
    folderId = library.libraryFolderId;
    const [series] = await ctx.db
      .insert(schema.bookSeries)
      .values({ name: `Playlist Saga ${run}`, normalizedName: `playlist saga ${run}` })
      .returning({ id: schema.bookSeries.id });
    seriesId = series!.id;
  });

  afterAll(async () => {
    if (!ctx) return;
    if (seriesId) await ctx.db.delete(schema.bookSeries).where(inArray(schema.bookSeries.id, [seriesId]));
    if (libraryId) await ctx.db.delete(schema.libraries).where(inArray(schema.libraries.id, [libraryId]));
    await closeE2EContext(ctx);
  });

  it('adds the owned books in reading order and keeps the missing volume as wanted', async (test) => {
    if (!playlists) test.skip();
    const bookIds: number[] = [];
    for (const [index, title] of ['One', 'Three'].entries()) {
      const [book] = await ctx.db
        .insert(schema.books)
        .values({ libraryId, libraryFolderId: folderId, folderPath: `/e2e/${run}/${index}`, status: 'present' })
        .returning({ id: schema.books.id });
      await ctx.db.insert(schema.bookMetadata).values({ bookId: book!.id, title });
      await ctx.db.insert(schema.bookFiles).values({
        bookId: book!.id,
        libraryFolderId: folderId,
        absolutePath: `/e2e/${run}/${index}/f.epub`,
        ino: BigInt(book!.id),
        format: 'epub',
        role: 'content',
      });
      await ctx.db.insert(schema.bookSeriesMemberships).values({ bookId: book!.id, seriesId, seriesIndex: index === 0 ? '1' : '3' });
      bookIds.push(book!.id);
    }
    const volumes = await ctx.db
      .insert(schema.seriesVolumes)
      .values(
        ['One', 'Two', 'Three'].map((title, index) => ({
          seriesId,
          title,
          position: index + 1,
          label: String(index + 1),
          kind: 'main' as const,
          releaseDate: '2020-01-01',
        })),
      )
      .returning({ id: schema.seriesVolumes.id });
    await ctx.db.insert(schema.seriesVolumeBooks).values([
      { volumeId: volumes[0]!.id, bookId: bookIds[0]!, matchedBy: 'title' },
      { volumeId: volumes[2]!.id, bookId: bookIds[1]!, matchedBy: 'title' },
    ]);

    const timeline = (await inject('GET', `/series-catalog/${seriesId}/timeline`)).json() as { volumes: { title: string; bookIds: number[] }[] };
    const owned = timeline.volumes.flatMap((volume) => volume.bookIds);
    const wanted = timeline.volumes
      .filter((volume) => volume.bookIds.length === 0)
      .map((volume) => ({ title: volume.title, author: null, isbn: null }));
    expect(owned).toEqual(bookIds);
    expect(wanted.map((entry) => entry.title)).toEqual(['Two']);

    const created = await inject('POST', '/playlists', { name: `Playlist Saga ${run}` });
    expect(created.statusCode).toBeLessThan(300);
    const playlistId = (created.json() as { id: number }).id;
    const added = await inject('POST', `/playlists/${playlistId}/items`, { bookIds: owned, wanted });
    expect(added.statusCode).toBeLessThan(300);
    const items = (await inject('GET', `/playlists/${playlistId}/items`)).json() as unknown;
    const rows = (Array.isArray(items) ? items : ((items as { items?: unknown[] }).items ?? [])) as {
      bookId?: number | null;
      title?: string;
      wanted?: unknown;
    }[];
    expect(rows.filter((row) => row.bookId).map((row) => row.bookId)).toEqual(bookIds);
    expect(rows.some((row) => !row.bookId && JSON.stringify(row).includes('Two'))).toBe(true);
    await inject('DELETE', `/playlists/${playlistId}`);
  });
});
