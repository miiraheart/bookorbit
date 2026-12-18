/**
 * Where somebody is in a book, against a real Postgres: the reading time counted since her last
 * confirmed place (a session that began before it counts only for its part after it), and a place
 * kept for one text of a book counting for nothing once another text is written.
 */
import { randomUUID } from 'crypto';

import { and, eq } from 'drizzle-orm';

import * as schema from '../src/db/schema';
import { CompanionPositionRepository } from '../src/modules/companion-position/companion-position.repository';
import {
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createLibraryWithFolder,
  createUserAndLogin,
  type AuthorizationMatrixE2EContext,
} from './e2e/authorization-matrix/authorization-matrix-harness';

describe('Companion positions (e2e)', { timeout: 90_000 }, () => {
  let ctx!: AuthorizationMatrixE2EContext;
  let positions!: CompanionPositionRepository;
  let userId = 0;
  let bookId = 0;
  let fileId = 0;

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
    positions = new CompanionPositionRepository(ctx.db as never);
    userId = (await createUserAndLogin(ctx)).userId;
    const library = await createLibraryWithFolder(ctx);
    const slug = `companion-${randomUUID()}`;
    const [book] = await ctx.db
      .insert(schema.books)
      .values({ libraryId: library.libraryId, libraryFolderId: library.libraryFolderId, folderPath: `${library.folderPath}/${slug}` })
      .returning({ id: schema.books.id });
    bookId = book!.id;
    const [file] = await ctx.db
      .insert(schema.bookFiles)
      .values({
        bookId,
        libraryFolderId: library.libraryFolderId,
        absolutePath: `${library.folderPath}/${slug}/${slug}.epub`,
        relPath: `${slug}/${slug}.epub`,
        ino: BigInt(Date.now()),
        sizeBytes: 2048,
        format: 'epub',
        role: 'content',
      })
      .returning({ id: schema.bookFiles.id });
    fileId = file!.id;
  });

  afterAll(async () => {
    await closeAuthorizationMatrixE2EContext(ctx);
  });

  it('counts only the reading after the confirmed place', async () => {
    const since = new Date('2026-12-10T12:00:00Z');
    const minute = 60_000;
    const session = (id: string, start: Date, minutes: number) => ({
      userId,
      bookId,
      bookFileId: fileId,
      sessionId: `${id}-${randomUUID()}`,
      startedAt: start,
      endedAt: new Date(start.getTime() + minutes * minute),
      durationSeconds: minutes * 60,
    });
    await ctx.db
      .insert(schema.readingSessions)
      .values([
        session('before', new Date(since.getTime() - 60 * minute), 30),
        session('straddling', new Date(since.getTime() - 10 * minute), 25),
        session('after', new Date(since.getTime() + 30 * minute), 20),
      ]);

    expect(await positions.readingSeconds(userId, fileId, since)).toBe((15 + 20) * 60);
    expect(await positions.readingSeconds(userId, fileId, null)).toBe((30 + 25 + 20) * 60);
  });

  it('keeps a place for one text only, and records her status with a place she sets', async () => {
    await positions.setOverride(userId, bookId, 'text-a', { whole: false, s: 4 }, 'reading');
    await positions.confirm(userId, bookId, 'text-a', 6);
    await positions.setPending(userId, bookId, 'text-a', 20);
    const kept = await positions.position(userId, bookId);
    expect(kept).toMatchObject({ textKey: 'text-a', overrideS: 4, overrideStatus: 'reading', confirmedS: 6, pendingJumpS: 20 });

    await positions.confirm(userId, bookId, 'text-b', 3);
    const [row] = await ctx.db
      .select()
      .from(schema.companionPositions)
      .where(and(eq(schema.companionPositions.userId, userId), eq(schema.companionPositions.bookId, bookId)));
    expect(row).toMatchObject({
      textKey: 'text-b',
      overrideS: null,
      overrideWhole: false,
      overrideSetAt: null,
      overrideStatus: null,
      confirmedS: 3,
      pendingJumpS: null,
      refusedJumpS: null,
    });
  });
});
