/**
 * Where she said she is in a book, against the real status writers: only a finish she marks herself
 * replaces it. A finish her Kobo or KOReader marked, and any edit of that read later, leave it holding.
 */
import { randomUUID } from 'crypto';

import * as schema from '../src/db/schema';
import { CompanionPositionRepository } from '../src/modules/companion-position/companion-position.repository';
import { CompanionPositionService } from '../src/modules/companion-position/companion-position.service';
import { ReadingAttemptService } from '../src/modules/user-book-status/reading-attempt.service';
import { UserBookStatusService } from '../src/modules/user-book-status/user-book-status.service';
import {
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createLibraryWithFolder,
  createUserAndLogin,
  type AuthorizationMatrixE2EContext,
  type CreatedLibrary,
} from './e2e/authorization-matrix/authorization-matrix-harness';

const TEXT = 'text-finish-case';

describe('Constellations place and her finishes (e2e)', { timeout: 90_000 }, () => {
  let ctx!: AuthorizationMatrixE2EContext;
  let library!: CreatedLibrary;
  let statuses!: UserBookStatusService;
  let attempts!: ReadingAttemptService;
  let stored!: CompanionPositionRepository;
  let places!: CompanionPositionService;
  let userId = 0;

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
    statuses = ctx.app.get(UserBookStatusService);
    attempts = ctx.app.get(ReadingAttemptService);
    stored = ctx.app.get(CompanionPositionRepository);
    places = ctx.app.get(CompanionPositionService);
    userId = (await createUserAndLogin(ctx)).userId;
    library = await createLibraryWithFolder(ctx);
  });

  afterAll(async () => {
    await closeAuthorizationMatrixE2EContext(ctx);
  });

  /** A book she started by hand and set her place in, at section 4. */
  async function startedAndPlaced(): Promise<number> {
    const [book] = await ctx.db
      .insert(schema.books)
      .values({ libraryId: library.libraryId, libraryFolderId: library.libraryFolderId, folderPath: `${library.folderPath}/finish-${randomUUID()}` })
      .returning({ id: schema.books.id });
    await statuses.setManual(userId, book!.id, 'reading', 'UTC');
    await places.setOverride(userId, book!.id, TEXT, { whole: false, s: 4 });
    expect(await saidPlace(book!.id)).toBe(4);
    return book!.id;
  }

  async function saidPlace(bookId: number): Promise<number | null> {
    return (await stored.position(userId, bookId))?.overrideS ?? null;
  }

  async function settled(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  it('opens the whole book once she marks it read herself', async () => {
    const bookId = await startedAndPlaced();
    await statuses.setManual(userId, bookId, 'read', 'UTC');
    await settled();
    expect(await saidPlace(bookId)).toBeNull();
    expect((await places.cutFor(userId, bookId, null)).cut).toEqual({ kind: 'whole', reason: 'marked-read' });
  });

  it('opens the whole book when she marks it read among others', async () => {
    const bookId = await startedAndPlaced();
    await statuses.bulkSetManual(userId, [bookId], 'read');
    await settled();
    expect(await saidPlace(bookId)).toBeNull();
    expect((await places.cutFor(userId, bookId, null)).cut).toEqual({ kind: 'whole', reason: 'marked-read' });
  });

  it('keeps her place when her Kobo or KOReader finishes the read she started by hand', async () => {
    for (const origin of ['kobo', 'koreader'] as const) {
      const bookId = await startedAndPlaced();
      await statuses.autoUpdate(userId, bookId, 100, null, null, { origin, occurredAt: new Date(), meaningfulActivity: true });
      await settled();
      expect((await statuses.findOne(userId, bookId))?.status).toBe('read');
      expect(await saidPlace(bookId)).toBe(4);
    }
  });

  it('keeps her place when she edits the read her device finished', async () => {
    const bookId = await startedAndPlaced();
    await statuses.autoUpdate(userId, bookId, 100, null, null, { origin: 'kobo', occurredAt: new Date(), meaningfulActivity: true });
    const [attempt] = (await attempts.list(userId, bookId)).items;
    await attempts.update(userId, bookId, attempt!.id, { startedOn: '2026-01-02' });
    await settled();
    expect((await statuses.findOne(userId, bookId))?.source).toBe('manual');
    expect(await saidPlace(bookId)).toBe(4);
  });
});
