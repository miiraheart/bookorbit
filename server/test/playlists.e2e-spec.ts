import { randomUUID } from 'crypto';
import { eq } from 'drizzle-orm';

import type {
  PlaylistBookIndex,
  PlaylistDetail,
  PlaylistImportPreview,
  PlaylistItemsResponse,
  PlaylistSummary,
  UpNextResponse,
} from '@bookorbit/types';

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
let ino = 9_100_000;

describe('Playlists (e2e)', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let ctx!: AuthorizationMatrixE2EContext;
  let library!: CreatedLibrary;
  let hidden!: CreatedLibrary;
  let owner!: TestUserSession;
  let stranger!: TestUserSession;
  let books!: { ebook: number; audio: number; pair: number; isbn: number };
  let hiddenBook!: number;
  const libraryName = `playlists-${randomUUID()}`;

  async function addBook(
    target: CreatedLibrary,
    title: string,
    formats: Array<{ format: string; seconds?: number }>,
    isbn13?: string,
  ): Promise<number> {
    const slug = `${title.replace(/\W+/g, '-')}-${randomUUID().slice(0, 6)}`;
    const [book] = await ctx.db
      .insert(schema.books)
      .values({ libraryId: target.libraryId, libraryFolderId: target.libraryFolderId, folderPath: slug, status: 'present' })
      .returning({ id: schema.books.id });
    await ctx.db.insert(schema.bookMetadata).values({ bookId: book!.id, title, isbn13: isbn13 ?? null });
    for (const { format, seconds } of formats) {
      ino += 1;
      await ctx.db.insert(schema.bookFiles).values({
        bookId: book!.id,
        libraryFolderId: target.libraryFolderId,
        absolutePath: `${target.folderPath}/${slug}/${slug}.${format}`,
        relPath: `${slug}/${slug}.${format}`,
        ino: BigInt(ino),
        sizeBytes: 2048,
        format,
        role: 'content',
        durationSeconds: seconds ?? null,
      });
    }
    return book!.id;
  }

  const call = (session: TestUserSession, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object) =>
    ctx.app.inject({ method, url: `/api/v1${url}`, headers: authHeader(session.accessToken), ...(payload ? { payload } : {}) });

  async function create(name: string, extra: object = {}): Promise<PlaylistDetail> {
    const response = await call(owner, 'POST', '/playlists', { name, ...extra });
    expect(response.statusCode).toBe(201);
    return response.json<PlaylistDetail>();
  }

  const items = async (id: number) => (await call(owner, 'GET', `/playlists/${id}/items`)).json<PlaylistItemsResponse>();

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
    library = await createLibraryWithFolder(ctx, { name: libraryName });
    hidden = await createLibraryWithFolder(ctx, { name: `playlists-hidden-${randomUUID()}` });
    owner = await createUserAndLogin(ctx);
    stranger = await createUserAndLogin(ctx);
    await grantLibraryAccess(ctx, owner.userId, library.libraryId);
    await grantLibraryAccess(ctx, stranger.userId, library.libraryId);
    books = {
      ebook: await addBook(library, 'Paper Moon', [{ format: 'epub' }]),
      audio: await addBook(library, 'Sound Sea', [{ format: 'm4b', seconds: 3600 }]),
      pair: await addBook(library, 'Both Ways', [{ format: 'epub' }, { format: 'mp3', seconds: 600 }]),
      isbn: await addBook(library, 'Numbered Thing', [{ format: 'epub' }], '9782070360024'),
    };
    hiddenBook = await addBook(hidden, 'Secret Shelf', [{ format: 'epub' }]);
  });

  afterAll(async () => {
    await closeAuthorizationMatrixE2EContext(ctx);
  });

  it('adds books in the order given, at the end, the start or a position, and skips repeats and hidden books', async () => {
    const list = await create(`Order ${randomUUID()}`);

    const first = await call(owner, 'POST', `/playlists/${list.id}/items`, { bookIds: [books.audio, books.ebook, books.audio, hiddenBook] });
    expect(first.json()).toEqual({ added: 2, skipped: 2 });
    await call(owner, 'POST', `/playlists/${list.id}/items`, { bookIds: [books.pair], at: 'start' });
    await call(owner, 'POST', `/playlists/${list.id}/items`, { bookIds: [books.isbn], at: 2 });
    const bad = await call(owner, 'POST', `/playlists/${list.id}/items`, { bookIds: [books.isbn], at: 0 });
    expect(bad.statusCode).toBe(400);

    const view = await items(list.id);
    expect(view.items.map((item) => item.bookId)).toEqual([books.pair, books.isbn, books.audio, books.ebook]);
    expect(view.items.map((item) => item.position)).toEqual([0, 1, 2, 3]);
    expect(view.playlist.itemCount).toBe(4);
    expect(view.playlist.totalSeconds).toBe(4200);
    expect(view.items[0]).toMatchObject({ hasAudio: true, hasEbook: true, durationSeconds: 600 });
    expect(view.items[3]).toMatchObject({ hasAudio: false, hasEbook: true, durationSeconds: null });
  });

  it('reorders, removes with gapless positions, and edits a row', async () => {
    const list = await create(`Edit ${randomUUID()}`);
    await call(owner, 'POST', `/playlists/${list.id}/items`, { bookIds: [books.ebook, books.audio, books.pair] });
    const ids = (await items(list.id)).items.map((item) => item.id!);

    expect((await call(owner, 'PUT', `/playlists/${list.id}/items/order`, { itemIds: [ids[2], ids[0], ids[1]] })).statusCode).toBe(204);
    expect((await call(owner, 'DELETE', `/playlists/${list.id}/items`, { itemIds: [ids[0]] })).json()).toEqual({ removed: 1 });
    const patch = await call(owner, 'PATCH', `/playlists/${list.id}/items/${ids[1]}`, {
      note: ' for the train ',
      dueDate: '2026-12-31',
      format: 'audiobook',
      position: 1,
    });
    expect(patch.statusCode).toBe(200);

    const view = await items(list.id);
    expect(view.items.map((item) => [item.bookId, item.position])).toEqual([
      [books.audio, 0],
      [books.pair, 1],
    ]);
    expect(view.items[0]).toMatchObject({ note: 'for the train', dueDate: '2026-12-31', format: 'audiobook' });
  });

  it('keeps playlists private to their owner', async () => {
    const list = await create(`Private ${randomUUID()}`);

    expect((await call(stranger, 'GET', `/playlists/${list.id}`)).statusCode).toBe(404);
    expect((await call(stranger, 'POST', `/playlists/${list.id}/items`, { bookIds: [books.ebook] })).statusCode).toBe(404);
    expect((await call(stranger, 'DELETE', `/playlists/${list.id}`)).statusCode).toBe(404);
    expect((await call(stranger, 'GET', '/playlists')).json<PlaylistSummary[]>().some((row) => row.id === list.id)).toBe(false);
  });

  it('refuses a second playlist with the same name, whatever the case', async () => {
    const name = `Dup ${randomUUID()}`;
    await create(name);

    expect((await call(owner, 'POST', '/playlists', { name: name.toUpperCase() })).statusCode).toBe(409);
  });

  it('moves and copies rows, bulk-adds to several lists, and duplicates', async () => {
    const from = await create(`From ${randomUUID()}`);
    const to = await create(`To ${randomUUID()}`);
    await call(owner, 'POST', `/playlists/${from.id}/items`, { bookIds: [books.ebook, books.audio] });
    const [firstId] = (await items(from.id)).items.map((item) => item.id!);

    await call(owner, 'POST', `/playlists/${from.id}/items/move`, { itemIds: [firstId], toPlaylistId: to.id, copy: true });
    expect((await items(from.id)).items).toHaveLength(2);
    await call(owner, 'POST', `/playlists/${from.id}/items/move`, { itemIds: [firstId], toPlaylistId: to.id });
    expect((await items(from.id)).items.map((item) => item.bookId)).toEqual([books.audio]);
    expect((await items(to.id)).items.map((item) => item.bookId)).toEqual([books.ebook]);

    const newName = `Fresh ${randomUUID()}`;
    const bulk = await call(owner, 'POST', '/playlists/bulk', { bookIds: [books.pair, books.isbn], playlistIds: [to.id], create: { name: newName } });
    expect(bulk.statusCode).toBe(201);
    expect(bulk.json().added).toBe(4);

    const copy = await call(owner, 'POST', `/playlists/${to.id}/duplicate`);
    expect((await items(copy.json<PlaylistDetail>().id)).items.map((item) => item.bookId)).toEqual([books.ebook, books.pair, books.isbn]);
  });

  it('fills a smart playlist from its rules, caps it by minutes, and freezes it', async () => {
    const smart = await create(`Smart ${randomUUID()}`, {
      kind: 'smart',
      filter: { type: 'group', join: 'AND', rules: [{ type: 'rule', field: 'library', operator: 'includesAny', value: [libraryName] }] },
      limitMinutes: 70,
      limitPick: 'shortest',
    });

    const view = await items(smart.id);
    expect(view.items.every((item) => item.id === null)).toBe(true);
    expect(view.items.map((item) => item.bookId)).toEqual([books.pair, books.audio]);
    expect((await call(owner, 'POST', `/playlists/${smart.id}/items`, { bookIds: [books.ebook] })).statusCode).toBe(400);

    const frozen = await call(owner, 'POST', `/playlists/${smart.id}/freeze`);
    expect(frozen.json<PlaylistDetail>().kind).toBe('manual');
    expect((await items(frozen.json<PlaylistDetail>().id)).items.map((item) => item.bookId)).toEqual([books.pair, books.audio]);
  });

  it('answers which playlists hold a book, and what comes next', async () => {
    const list = await create(`Index ${randomUUID()}`);
    await call(owner, 'POST', `/playlists/${list.id}/items`, { bookIds: [books.ebook, books.audio] });
    await ctx.db.insert(schema.userBookStatus).values({ userId: owner.userId, bookId: books.ebook, status: 'read', source: 'manual' });

    const index = (await call(owner, 'GET', '/playlists/book-index')).json<PlaylistBookIndex>();
    expect(index.books[books.audio]).toContain(list.id);
    expect(index.playlists.find((row) => row.id === list.id)?.name).toBe(list.name);

    const next = await call(owner, 'GET', `/playlists/${list.id}/next`);
    expect(next.json().item.bookId).toBe(books.audio);
    expect((await items(list.id)).items[0]!.finished).toBe(true);

    await ctx.db.delete(schema.userBookStatus).where(eq(schema.userBookStatus.bookId, books.ebook));
  });

  it('imports with a match step, keeps unmatched rows as wanted, and remembers a fix', async () => {
    const csv = 'Title,Author,ISBN13\nWhatever Title,Someone,9782070360024\nPaper Moon,,\nNot Here At All,Nobody,\n';
    const preview = (await call(owner, 'POST', '/playlists/import/preview', { format: 'csv', content: csv })).json<PlaylistImportPreview>();
    expect(preview.rows.map((row) => [row.status, row.bookId])).toEqual([
      ['matched', books.isbn],
      ['matched', books.ebook],
      ['unmatched', null],
    ]);

    const rows = preview.rows.map((row) => ({
      title: row.title,
      author: row.author,
      isbn: row.isbn,
      label: row.label,
      sourceKey: row.sourceKey,
      bookId: row.index === 2 ? null : row.bookId,
      remember: row.index === 1,
    }));
    rows[1]!.bookId = books.pair;
    const created = await call(owner, 'POST', '/playlists/import/confirm', { name: `Imported ${randomUUID()}`, rows });
    expect(created.statusCode).toBe(201);

    const view = await items(created.json<PlaylistDetail>().id);
    expect(view.items.map((item) => item.bookId)).toEqual([books.isbn, books.pair, null]);
    expect(view.items[2]!.wanted).toMatchObject({ title: 'Not Here At All', author: 'Nobody' });

    const again = (await call(owner, 'POST', '/playlists/import/preview', { format: 'csv', content: csv })).json<PlaylistImportPreview>();
    expect(again.rows[1]).toMatchObject({ status: 'remembered', bookId: books.pair });
  });

  it('keeps a book the library lacks as a wanted row, and refuses an empty add', async () => {
    const list = await create(`Wanted ${randomUUID()}`);

    const added = await call(owner, 'POST', `/playlists/${list.id}/items`, {
      bookIds: [],
      wanted: [{ title: 'Elsewhere', author: 'A. Writer', isbn: '978-0-00-000000-2' }],
    });
    expect(added.json()).toEqual({ added: 1, skipped: 0 });
    expect((await call(owner, 'POST', `/playlists/${list.id}/items`, { bookIds: [] })).statusCode).toBe(400);

    const [row] = (await items(list.id)).items;
    expect(row).toMatchObject({ bookId: null, wanted: { title: 'Elsewhere', author: 'A. Writer', isbn: '9780000000002', requestId: null } });
  });

  describe('Up next', () => {
    const upNext = async () => (await call(owner, 'GET', '/playlists/up-next')).json<UpNextResponse>();

    it('mirrors the Next Up queue, writes back through the playlist routes, and stays out of the list', async () => {
      await call(owner, 'POST', '/next-up/books', { bookIds: [books.ebook, books.audio], position: 'end' });

      const view = await upNext();
      expect(view.playlist.kind).toBe('queue');
      expect(view.items.map((item) => item.bookId)).toEqual([books.ebook, books.audio]);
      const queueId = view.playlist.id;
      expect((await call(owner, 'GET', '/playlists')).json<PlaylistSummary[]>().some((row) => row.id === queueId)).toBe(false);

      await call(owner, 'POST', `/playlists/${queueId}/items`, { bookIds: [books.pair], at: 'start' });
      const reordered = (await upNext()).items;
      expect(reordered.map((item) => item.bookId)).toEqual([books.pair, books.ebook, books.audio]);

      await call(owner, 'PUT', `/playlists/${queueId}/items/order`, { itemIds: [reordered[2]!.id, reordered[0]!.id, reordered[1]!.id] });
      expect((await call(owner, 'GET', '/next-up')).json<{ bookIds: number[] }>().bookIds).toEqual([books.audio, books.pair, books.ebook]);

      await call(owner, 'PATCH', `/playlists/${queueId}/items/${reordered[1]!.id}`, { note: 'on the plane' });
      await call(owner, 'DELETE', `/playlists/${queueId}/items`, { itemIds: [reordered[0]!.id] });
      expect((await call(owner, 'GET', '/next-up')).json<{ bookIds: number[] }>().bookIds).toEqual([books.audio, books.ebook]);
      expect((await upNext()).items.find((item) => item.bookId === books.ebook)?.note).toBe('on the plane');

      await call(owner, 'POST', `/playlists/${queueId}/items`, { bookIds: [], wanted: [{ title: 'Someday' }] });
      expect((await upNext()).items.at(-1)).toMatchObject({ bookId: null, wanted: { title: 'Someday' } });

      expect((await call(owner, 'DELETE', `/playlists/${queueId}`)).statusCode).toBe(400);
      expect((await call(owner, 'PATCH', `/playlists/${queueId}`, { name: 'Mine' })).statusCode).toBe(400);
    });

    it('keeps finished books in a short history with undo', async () => {
      await call(owner, 'POST', '/next-up/books', { bookIds: [books.isbn], position: 'next' });
      await call(owner, 'PATCH', `/books/${books.isbn}/status`, { status: 'read' });
      await vi.waitFor(async () => expect((await upNext()).history.map((row) => row.bookId)).toContain(books.isbn));
      expect((await upNext()).items.some((item) => item.bookId === books.isbn)).toBe(false);

      const undone = (await call(owner, 'POST', '/playlists/up-next/undo', { bookId: books.isbn })).json<UpNextResponse>();
      expect(undone.items[0]?.bookId).toBe(books.isbn);
      expect(undone.history.some((row) => row.bookId === books.isbn)).toBe(false);
      await ctx.db.delete(schema.userBookStatus).where(eq(schema.userBookStatus.bookId, books.isbn));
    });

    it('fills from a playlist, after the queue or instead of it', async () => {
      const source = await create(`Fill ${randomUUID()}`);
      await call(owner, 'POST', `/playlists/${source.id}/items`, { bookIds: [books.pair, books.ebook] });

      const replaced = await call(owner, 'POST', '/playlists/up-next/fill', { source: 'playlist', id: source.id, mode: 'replace' });
      expect(replaced.statusCode).toBe(200);
      expect((await upNext()).items.filter((item) => item.bookId !== null).map((item) => item.bookId)).toEqual([books.pair, books.ebook]);

      await call(owner, 'POST', '/playlists/up-next/fill', { source: 'playlist', id: source.id, mode: 'append' });
      expect((await call(owner, 'GET', '/next-up')).json<{ bookIds: number[] }>().bookIds).toEqual([books.pair, books.ebook]);
    });
  });

  it('exports a list as CSV', async () => {
    const list = await create(`Export ${randomUUID()}`);
    await call(owner, 'POST', `/playlists/${list.id}/items`, { bookIds: [books.ebook] });

    const response = await call(owner, 'GET', `/playlists/${list.id}/export?format=csv`);

    expect(response.headers['content-type']).toContain('text/csv');
    expect(response.body.split('\n')[1]).toBe('1,Paper Moon,,,,,');
  });
});
