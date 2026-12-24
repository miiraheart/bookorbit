import { randomUUID } from 'crypto';

import { and, eq } from 'drizzle-orm';
import {
  PROGRESS_SUPERSEDED_ERROR_CODE,
  type AudiobookManifest,
  type AudiobookPlaybackState,
  type ReadingProgressListResponse,
  type ReadingProgressWriteResponse,
} from '@bookorbit/types';

import * as schema from '../src/db/schema';
import { createEpubFixture, writeFixtureFile } from './e2e/reader-state-isolation/reader-state-isolation-fixture-builder';
import {
  authHeader,
  closeReaderStateIsolationE2EContext,
  createLibraryWithFolder,
  createReaderStateIsolationE2EContext,
  createUserAndLogin,
  grantLibraryAccess,
  locateBookByAbsolutePath,
  loginForToken,
  triggerAndWaitForLibraryScan,
  type LocatedBookFile,
  type ReaderStateIsolationE2EContext,
} from './e2e/reader-state-isolation/reader-state-isolation-harness';

// The incident: a web read-along on the iPad reached 63%, then the iPhone resumed its own old spot
// and saved 29.75% over it on every format. Two sign-ins of one user stand for the two devices.
describe('Progress guard against stale devices (e2e)', { timeout: 120_000 }, () => {
  let ctx!: ReaderStateIsolationE2EContext;
  let audio!: LocatedBookFile;
  let epub!: LocatedBookFile;
  let ipad = '';
  let iphone = '';
  let userId = 0;
  let manifest!: AudiobookManifest;

  beforeAll(async () => {
    ctx = await createReaderStateIsolationE2EContext();
    const library = await createLibraryWithFolder(ctx, { name: `progress-guard-${randomUUID()}` });
    const audioPath = await writeFixtureFile(library.folderPath, 'guarded-audio.mp3', 'guarded-audio');
    const epubPath = await createEpubFixture(library.folderPath, 'guarded-reader.epub', { title: 'Guarded EPUB' });
    await triggerAndWaitForLibraryScan(ctx, library.libraryId);
    audio = await locateBookByAbsolutePath(ctx, audioPath);
    epub = await locateBookByAbsolutePath(ctx, epubPath);
    await ctx.db.update(schema.bookFiles).set({ durationSeconds: 1_000 }).where(eq(schema.bookFiles.id, audio.bookFileId));

    const user = await createUserAndLogin(ctx);
    userId = user.userId;
    await grantLibraryAccess(ctx, user.userId, library.libraryId, 'viewer');
    ipad = user.accessToken;
    iphone = (await loginForToken(ctx.app, user.username, user.password))!;

    const response = await ctx.app.inject({ method: 'GET', url: `/api/v1/audiobooks/${audio.bookId}/manifest`, headers: authHeader(ipad) });
    manifest = response.json<AudiobookManifest>();
  }, 120_000);

  beforeEach(async () => {
    await ctx.db.delete(schema.audiobookProgress).where(eq(schema.audiobookProgress.userId, userId));
    await ctx.db.delete(schema.readingProgress).where(eq(schema.readingProgress.userId, userId));
  });

  afterAll(async () => {
    if (ctx) await closeReaderStateIsolationE2EContext(ctx);
  });

  const putPlayback = (token: string, positionMs: number, baseRevision: number, extra: Record<string, unknown> = {}) =>
    ctx.app.inject({
      method: 'PUT',
      url: `/api/v1/audiobooks/${audio.bookId}/playback-state`,
      headers: authHeader(token),
      payload: {
        assetId: manifest.assets[0]!.assetId,
        positionMs,
        capturedAt: new Date().toISOString(),
        operationId: randomUUID(),
        baseRevision,
        manifestRevision: manifest.revision,
        ...extra,
      },
    });

  const getPlayback = async (token: string) => {
    const response = await ctx.app.inject({ method: 'GET', url: `/api/v1/audiobooks/${audio.bookId}/playback-state`, headers: authHeader(token) });
    return response.json<AudiobookPlaybackState>();
  };

  const putText = (token: string, percentage: number, extra: Record<string, unknown> = {}) =>
    ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/reading-progress',
      headers: authHeader(token),
      payload: { writes: [{ fileId: epub.bookFileId, kind: 'text', percentage, text: { cfi: null }, ...extra }] },
    });

  const getText = async (token: string) => {
    const response = await ctx.app.inject({ method: 'GET', url: `/api/v1/reading-progress?fileId=${epub.bookFileId}`, headers: authHeader(token) });
    return response.json<ReadingProgressListResponse>().items[0]!;
  };

  describe('audiobook playback-state', () => {
    it('refuses a device that last saw 30% saving 29.75% over 63%, and answers with 63%', async () => {
      expect((await putPlayback(iphone, 300_000, 0)).statusCode).toBe(200);
      const atThirty = await getPlayback(iphone);
      expect((await putPlayback(ipad, 630_000, atThirty.revision)).statusCode).toBe(200);

      const stale = await putPlayback(iphone, 297_500, atThirty.revision);
      expect(stale.statusCode).toBe(409);

      // Even holding the current revision, which any client gets by reading the state again.
      const current = await getPlayback(iphone);
      const resent = await putPlayback(iphone, 297_500, current.revision);
      expect(resent.statusCode).toBe(409);
      expect(resent.json()).toMatchObject({
        errorCode: PROGRESS_SUPERSEDED_ERROR_CODE,
        errorMeta: { positionMs: 630_000, percentage: 63, revision: current.revision },
      });
      expect(await getPlayback(ipad)).toMatchObject({ positionMs: 630_000, percentage: 63 });
    });

    it('lets the device that reached 63% seek back', async () => {
      expect((await putPlayback(iphone, 630_000, 0)).statusCode).toBe(200);
      const atSixtyThree = await getPlayback(iphone);

      const back = await putPlayback(iphone, 297_500, atSixtyThree.revision);
      expect(back.statusCode).toBe(200);
      expect(await getPlayback(ipad)).toMatchObject({ positionMs: 297_500 });
    });

    it('lets a player that says it saw 63% go back', async () => {
      expect((await putPlayback(ipad, 630_000, 0)).statusCode).toBe(200);
      const seen = await getPlayback(iphone);

      const back = await putPlayback(iphone, 297_500, seen.revision, { seenRevision: seen.revision });
      expect(back.statusCode).toBe(200);
    });

    it('stores nothing from the older audio-progress route for a device that never saw 63%, and answers as before', async () => {
      expect((await putPlayback(ipad, 630_000, 0)).statusCode).toBe(200);

      const legacy = await ctx.app.inject({
        method: 'PATCH',
        url: `/api/v1/books/${audio.bookId}/audio-progress`,
        headers: authHeader(iphone),
        payload: { currentFileId: audio.bookFileId, positionSeconds: 297.5, percentage: 29.75 },
      });
      expect(legacy.statusCode).toBe(204);
      expect(await getPlayback(ipad)).toMatchObject({ positionMs: 630_000 });
    });

    it('lets a device that never saw the end start over a book another device finished', async () => {
      expect((await putPlayback(ipad, 1_000_000, 0)).statusCode).toBe(200);
      const finished = await getPlayback(iphone);

      expect((await putPlayback(iphone, 0, finished.revision)).statusCode).toBe(200);
      expect(await getPlayback(ipad)).toMatchObject({ positionMs: 0 });
    });

    it('always lets a move forward land', async () => {
      expect((await putPlayback(ipad, 630_000, 0)).statusCode).toBe(200);
      const current = await getPlayback(iphone);
      expect((await putPlayback(iphone, 640_000, current.revision)).statusCode).toBe(200);
    });
  });

  describe('reading-progress', () => {
    it('answers a stale device with 63% as superseded and keeps 63%', async () => {
      expect((await putText(iphone, 30)).statusCode).toBe(200);
      expect((await putText(ipad, 63)).json<ReadingProgressWriteResponse>().results[0]!.status).toBe('saved');
      await getText(iphone);

      const stale = (await putText(iphone, 29.75, { editedAt: new Date().toISOString() })).json<ReadingProgressWriteResponse>();
      expect(stale.results[0]).toMatchObject({ status: 'superseded', progress: { percentage: 63 } });
      expect((await getText(ipad)).percentage).toBe(63);
    });

    it('lets the device that read to 63% turn back, and one that says it saw 63%', async () => {
      expect((await putText(iphone, 63)).statusCode).toBe(200);
      expect((await putText(iphone, 29.75)).json<ReadingProgressWriteResponse>().results[0]!.status).toBe('saved');

      expect((await putText(ipad, 70)).statusCode).toBe(200);
      const seen = await getText(iphone);
      const back = (await putText(iphone, 40, { seenAt: seen.text.updatedAt })).json<ReadingProgressWriteResponse>();
      expect(back.results[0]!.status).toBe('saved');
    });

    it('judges narration by its own marker, and accepts the stamp a GET showed as seen', async () => {
      const narrate = (token: string, percentage: number, extra: Record<string, unknown> = {}) =>
        ctx.app.inject({
          method: 'PUT',
          url: '/api/v1/reading-progress',
          headers: authHeader(token),
          payload: { writes: [{ fileId: epub.bookFileId, kind: 'narration', percentage, narration: { seconds: percentage * 10 }, ...extra }] },
        });
      expect((await narrate(ipad, 63)).statusCode).toBe(200);

      const unseen = (await narrate(iphone, 29.75)).json<ReadingProgressWriteResponse>();
      expect(unseen.results[0]).toMatchObject({ status: 'superseded', progress: { narration: { percentage: 63 } } });

      const shown = await getText(iphone);
      const seen = (await narrate(iphone, 29.75, { seenAt: shown.narration.updatedAt })).json<ReadingProgressWriteResponse>();
      expect(seen.results[0]!.status).toBe('saved');
    });

    it('records who moved each position', async () => {
      await putText(ipad, 63);
      const [row] = await ctx.db
        .select({ textWrittenBy: schema.readingProgress.textWrittenBy })
        .from(schema.readingProgress)
        .where(and(eq(schema.readingProgress.userId, userId), eq(schema.readingProgress.bookFileId, epub.bookFileId)));
      expect(row?.textWrittenBy).toMatch(/^session:\d+$/);
    });
  });
});
