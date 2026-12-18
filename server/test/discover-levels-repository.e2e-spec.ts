/**
 * "French at my level" rows against a real Postgres: only measured books of the libraries she can see,
 * that she has not read, in the asked levels, genres and unknown-words-a-page limit, easiest first, at
 * most the asked number.
 */
import { randomUUID } from 'crypto';

import * as schema from '../src/db/schema';
import { DiscoverLevelsRepository } from '../src/modules/discover/discover-levels.repository';
import {
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createLibraryWithFolder,
  createUserAndLogin,
  type AuthorizationMatrixE2EContext,
  type CreatedLibrary,
} from './e2e/authorization-matrix/authorization-matrix-harness';

describe('Discover level rows (e2e)', { timeout: 90_000 }, () => {
  let ctx!: AuthorizationMatrixE2EContext;
  let levels!: DiscoverLevelsRepository;
  let mine!: CreatedLibrary;
  let other!: CreatedLibrary;
  let userId = 0;
  const ids: Record<string, number> = {};

  async function measured(library: CreatedLibrary, name: string, cefr: string, unknownPerPage: number | null, genres: string[]) {
    const [book] = await ctx.db
      .insert(schema.books)
      .values({ libraryId: library.libraryId, libraryFolderId: library.libraryFolderId, folderPath: `${library.folderPath}/${name}-${randomUUID()}` })
      .returning({ id: schema.books.id });
    await ctx.db.insert(schema.discoverBookLevels).values({ bookId: book!.id, cefr, unknownPerPage, genres });
    ids[name] = book!.id;
  }

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
    levels = new DiscoverLevelsRepository(ctx.db as never);
    userId = (await createUserAndLogin(ctx)).userId;
    mine = await createLibraryWithFolder(ctx);
    other = await createLibraryWithFolder(ctx);
    await measured(mine, 'easyPolar', 'B1', 1, ['polar']);
    await measured(mine, 'hardPolar', 'B1', 9, ['polar']);
    await measured(mine, 'unmeasuredFantasy', 'B1', null, ['fantasy_epique']);
    await measured(mine, 'b2Fantasy', 'B2', 2, ['fantasy_epique', 'polar']);
    await measured(mine, 'readPolar', 'B1', 0, ['polar']);
    await measured(mine, 'c1Polar', 'C1', 3, ['polar']);
    await measured(other, 'hiddenPolar', 'B1', 0, ['polar']);
    await ctx.db.insert(schema.userBookStatus).values({ userId, bookId: ids.readPolar!, status: 'read' });
  });

  afterAll(async () => {
    await closeAuthorizationMatrixE2EContext(ctx);
  });

  const query = (over: Partial<Parameters<DiscoverLevelsRepository['levelRow']>[0]>) =>
    levels.levelRow({ userId, libraryIds: [mine.libraryId], levels: ['B1', 'B2'], unknown: null, genres: null, limit: 40, ...over });
  const names = (rows: { bookId: number }[]) => rows.map((row) => Object.keys(ids).find((name) => ids[name] === row.bookId));

  it('keeps her unread books of the libraries she can see, easiest first', async () => {
    expect(names(await query({}))).toEqual(['easyPolar', 'hardPolar', 'unmeasuredFantasy', 'b2Fantasy']);
    expect(names(await query({ libraryIds: [other.libraryId] }))).toEqual(['hiddenPolar']);
    expect(await query({ libraryIds: [] })).toEqual([]);
  });

  it('splits a row on the unknown-words limit, keeps books not measured for it on her side', async () => {
    expect(names(await query({ unknown: { atMost: 2 } }))).toEqual(['easyPolar', 'unmeasuredFantasy', 'b2Fantasy']);
    expect(names(await query({ unknown: { over: 2 } }))).toEqual(['hardPolar']);
  });

  it('keeps the genres of a tab and stops at the limit', async () => {
    expect(names(await query({ genres: ['fantasy_epique'] }))).toEqual(['unmeasuredFantasy', 'b2Fantasy']);
    expect(names(await query({ levels: ['C1'], genres: ['polar'] }))).toEqual(['c1Polar']);
    expect(names(await query({ limit: 2 }))).toEqual(['easyPolar', 'hardPolar']);
  });
});
