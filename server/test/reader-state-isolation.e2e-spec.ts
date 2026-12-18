import { randomUUID } from 'crypto';
import { mkdir, writeFile } from 'fs/promises';
import { dirname, join } from 'path';

import { and, eq, inArray } from 'drizzle-orm';
import { EPUB_COMFORT_KEYS, EPUB_READER_DEFAULTS, type AudiobookManifest } from '@bookorbit/types';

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
  triggerAndWaitForLibraryScan,
  type CreatedLibrary,
  type LocatedBookFile,
  type ReaderStateIsolationE2EContext,
  type TestUserSession,
} from './e2e/reader-state-isolation/reader-state-isolation-harness';

interface ScenarioRunResult {
  id: string;
  status: 'passed' | 'failed';
  durationMs: number;
  error?: string;
}

async function writeScenarioReport(results: ScenarioRunResult[]): Promise<void> {
  const reportDir = process.env.JUNIT_OUTPUT ? dirname(process.env.JUNIT_OUTPUT) : join(process.cwd(), '..', 'test-results', 'server');
  await mkdir(reportDir, { recursive: true });
  const reportPath = join(reportDir, 'reader-state-isolation-e2e-scenarios.json');
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        total: results.length,
        passed: results.filter((result) => result.status === 'passed').length,
        failed: results.filter((result) => result.status === 'failed').length,
        results,
      },
      null,
      2,
    ),
  );
}

describe('Reader state isolation (e2e)', { timeout: 120_000 }, () => {
  let ctx!: ReaderStateIsolationE2EContext;
  const scenarioResults: ScenarioRunResult[] = [];
  let scenarioStartedAt = 0;

  let sharedLibrary!: CreatedLibrary;
  let hiddenLibrary!: CreatedLibrary;

  let sharedEpub!: LocatedBookFile;
  let sharedAudioA!: LocatedBookFile;
  let sharedAudioB!: LocatedBookFile;
  let hiddenAudio!: LocatedBookFile;

  let userA!: TestUserSession;
  let userB!: TestUserSession;
  let outsider!: TestUserSession;

  beforeAll(async () => {
    ctx = await createReaderStateIsolationE2EContext();

    sharedLibrary = await createLibraryWithFolder(ctx, { name: `reader-shared-library-${randomUUID()}` });
    hiddenLibrary = await createLibraryWithFolder(ctx, { name: `reader-hidden-library-${randomUUID()}` });

    const sharedEpubPath = await createEpubFixture(sharedLibrary.folderPath, 'shared-reader.epub', { title: 'Reader Shared EPUB' });
    const sharedAudioAPath = await writeFixtureFile(sharedLibrary.folderPath, 'shared-audio-a.mp3', 'audio-a');
    const sharedAudioBPath = await writeFixtureFile(sharedLibrary.folderPath, 'shared-audio-b.mp3', 'audio-b');
    const hiddenAudioPath = await writeFixtureFile(hiddenLibrary.folderPath, 'hidden-audio.mp3', 'hidden-audio');

    await triggerAndWaitForLibraryScan(ctx, sharedLibrary.libraryId);
    await triggerAndWaitForLibraryScan(ctx, hiddenLibrary.libraryId);

    sharedEpub = await locateBookByAbsolutePath(ctx, sharedEpubPath);
    sharedAudioA = await locateBookByAbsolutePath(ctx, sharedAudioAPath);
    sharedAudioB = await locateBookByAbsolutePath(ctx, sharedAudioBPath);
    hiddenAudio = await locateBookByAbsolutePath(ctx, hiddenAudioPath);

    await ctx.db
      .update(schema.bookFiles)
      .set({ durationSeconds: 1_000 })
      .where(inArray(schema.bookFiles.id, [sharedAudioA.bookFileId, sharedAudioB.bookFileId, hiddenAudio.bookFileId]));

    userA = await createUserAndLogin(ctx);
    userB = await createUserAndLogin(ctx);
    outsider = await createUserAndLogin(ctx);

    await grantLibraryAccess(ctx, userA.userId, sharedLibrary.libraryId, 'viewer');
    await grantLibraryAccess(ctx, userB.userId, sharedLibrary.libraryId, 'viewer');
  }, 120_000);

  beforeEach(async () => {
    scenarioStartedAt = Date.now();
    await resetReaderState(ctx);
  });

  afterEach((taskContext) => {
    const result = taskContext.task.result;
    if (!result) return;

    const state = result.state === 'pass' ? 'passed' : 'failed';
    const error = result.errors?.[0]?.message;
    scenarioResults.push({
      id: taskContext.task.name,
      status: state,
      durationMs: Math.max(0, Date.now() - scenarioStartedAt),
      ...(error ? { error } : {}),
    });
  });

  afterAll(async () => {
    await writeScenarioReport(scenarioResults);
    if (ctx) {
      await closeReaderStateIsolationE2EContext(ctx);
    }
  });

  describe('bookmarks and annotations ownership', () => {
    it('isolates bookmark and annotation data per user and blocks cross-user mutations with 404', async () => {
      const bookmarkAResponse = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/${sharedEpub.bookId}/bookmarks`,
        headers: authHeader(userA.accessToken),
        payload: {
          cfi: 'epubcfi(/6/2!/4/2/1:0)',
          title: 'A Bookmark',
        },
      });
      expect(bookmarkAResponse.statusCode).toBe(201);
      const bookmarkA = bookmarkAResponse.json() as { id: number };

      const bookmarkBResponse = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/${sharedEpub.bookId}/bookmarks`,
        headers: authHeader(userB.accessToken),
        payload: {
          cfi: 'epubcfi(/6/2!/4/2/1:1)',
          title: 'B Bookmark',
        },
      });
      expect(bookmarkBResponse.statusCode).toBe(201);
      const bookmarkB = bookmarkBResponse.json() as { id: number };

      const userABookmarksResponse = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/books/${sharedEpub.bookId}/bookmarks`,
        headers: authHeader(userA.accessToken),
      });
      expect(userABookmarksResponse.statusCode).toBe(200);
      expect(userABookmarksResponse.json()).toMatchObject([{ id: bookmarkA.id }]);

      const userBBookmarksResponse = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/books/${sharedEpub.bookId}/bookmarks`,
        headers: authHeader(userB.accessToken),
      });
      expect(userBBookmarksResponse.statusCode).toBe(200);
      expect(userBBookmarksResponse.json()).toMatchObject([{ id: bookmarkB.id }]);

      const userADeleteUserBBookmark = await ctx.app.inject({
        method: 'DELETE',
        url: `/api/v1/books/${sharedEpub.bookId}/bookmarks/${bookmarkB.id}`,
        headers: authHeader(userA.accessToken),
      });
      expect(userADeleteUserBBookmark.statusCode).toBe(404);

      const annotationAResponse = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/${sharedEpub.bookId}/annotations`,
        headers: authHeader(userA.accessToken),
        payload: {
          cfi: 'epubcfi(/6/4!/2/2/1:0)',
          text: 'A Highlight',
          note: 'A Note',
        },
      });
      expect(annotationAResponse.statusCode).toBe(201);
      const annotationA = annotationAResponse.json() as { id: number };

      const annotationBResponse = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/${sharedEpub.bookId}/annotations`,
        headers: authHeader(userB.accessToken),
        payload: {
          cfi: 'epubcfi(/6/4!/2/2/1:1)',
          text: 'B Highlight',
          note: 'B Note',
        },
      });
      expect(annotationBResponse.statusCode).toBe(201);
      const annotationB = annotationBResponse.json() as { id: number };

      const userAUpdateUserBAnnotation = await ctx.app.inject({
        method: 'PATCH',
        url: `/api/v1/books/${sharedEpub.bookId}/annotations/${annotationB.id}`,
        headers: authHeader(userA.accessToken),
        payload: {
          note: 'attempted overwrite',
        },
      });
      expect(userAUpdateUserBAnnotation.statusCode).toBe(404);

      const userADeleteUserBAnnotation = await ctx.app.inject({
        method: 'DELETE',
        url: `/api/v1/books/${sharedEpub.bookId}/annotations/${annotationB.id}`,
        headers: authHeader(userA.accessToken),
      });
      expect(userADeleteUserBAnnotation.statusCode).toBe(404);

      const userAAnnotationsResponse = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/books/${sharedEpub.bookId}/annotations`,
        headers: authHeader(userA.accessToken),
      });
      expect(userAAnnotationsResponse.statusCode).toBe(200);
      expect(userAAnnotationsResponse.json()).toMatchObject([{ id: annotationA.id, note: 'A Note' }]);

      const userBAnnotationsResponse = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/books/${sharedEpub.bookId}/annotations`,
        headers: authHeader(userB.accessToken),
      });
      expect(userBAnnotationsResponse.statusCode).toBe(200);
      expect(userBAnnotationsResponse.json()).toMatchObject([{ id: annotationB.id, note: 'B Note' }]);
    });
  });

  describe('reader preferences ownership', () => {
    it('isolates per-book and default reader preferences per user', async () => {
      const preCustomizationResponse = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/reader/preferences/${sharedEpub.bookFileId}`,
        headers: authHeader(userA.accessToken),
      });
      expect(preCustomizationResponse.statusCode).toBe(200);
      expect(preCustomizationResponse.json()).toEqual({
        settings: null,
        isCustomized: false,
      });

      const userASettings = {
        themeName: 'dark',
        fontSize: 20,
      };
      const userBSettings = {
        themeName: 'sepia',
        fontSize: 14,
      };

      const userAUpsertPreference = await ctx.app.inject({
        method: 'PUT',
        url: `/api/v1/reader/preferences/${sharedEpub.bookFileId}`,
        headers: authHeader(userA.accessToken),
        payload: {
          settings: userASettings,
        },
      });
      expect(userAUpsertPreference.statusCode).toBe(204);

      const userBUpsertPreference = await ctx.app.inject({
        method: 'PUT',
        url: `/api/v1/reader/preferences/${sharedEpub.bookFileId}`,
        headers: authHeader(userB.accessToken),
        payload: {
          settings: userBSettings,
        },
      });
      expect(userBUpsertPreference.statusCode).toBe(204);

      const userAGetPreference = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/reader/preferences/${sharedEpub.bookFileId}`,
        headers: authHeader(userA.accessToken),
      });
      expect(userAGetPreference.statusCode).toBe(200);
      expect(userAGetPreference.json()).toEqual({
        settings: userASettings,
        isCustomized: true,
      });

      const userBGetPreference = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/reader/preferences/${sharedEpub.bookFileId}`,
        headers: authHeader(userB.accessToken),
      });
      expect(userBGetPreference.statusCode).toBe(200);
      expect(userBGetPreference.json()).toEqual({
        settings: userBSettings,
        isCustomized: true,
      });

      const userADefaults = {
        ...EPUB_READER_DEFAULTS,
        themeName: 'custom-a',
        fontSize: 18,
      };
      const userBDefaults = {
        ...EPUB_READER_DEFAULTS,
        themeName: 'custom-b',
        fontSize: 15,
      };

      const userAUpsertDefaults = await ctx.app.inject({
        method: 'PUT',
        url: '/api/v1/reader/defaults/epub',
        headers: authHeader(userA.accessToken),
        payload: {
          settings: userADefaults,
        },
      });
      expect(userAUpsertDefaults.statusCode).toBe(204);

      const userBUpsertDefaults = await ctx.app.inject({
        method: 'PUT',
        url: '/api/v1/reader/defaults/epub',
        headers: authHeader(userB.accessToken),
        payload: {
          settings: userBDefaults,
        },
      });
      expect(userBUpsertDefaults.statusCode).toBe(204);

      const userAGetDefaults = await ctx.app.inject({
        method: 'GET',
        url: '/api/v1/reader/defaults',
        headers: authHeader(userA.accessToken),
      });
      expect(userAGetDefaults.statusCode).toBe(200);
      expect(userAGetDefaults.json()).toMatchObject({
        epub: userADefaults,
      });

      const userBGetDefaults = await ctx.app.inject({
        method: 'GET',
        url: '/api/v1/reader/defaults',
        headers: authHeader(userB.accessToken),
      });
      expect(userBGetDefaults.statusCode).toBe(200);
      expect(userBGetDefaults.json()).toMatchObject({
        epub: userBDefaults,
      });
    });
  });

  describe('progress and audiobook playback-state ownership', () => {
    it('keeps file progress and audiobook playback state isolated per user', async () => {
      const userASaveFileProgress = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/files/${sharedEpub.bookFileId}/progress`,
        headers: authHeader(userA.accessToken),
        payload: {
          cfi: 'epubcfi(/6/8!/4/2/1:0)',
          percentage: 31.25,
        },
      });
      expect(userASaveFileProgress.statusCode).toBe(201);

      const userBSaveFileProgress = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/files/${sharedEpub.bookFileId}/progress`,
        headers: authHeader(userB.accessToken),
        payload: {
          cfi: 'epubcfi(/6/8!/4/2/1:1)',
          percentage: 75.5,
        },
      });
      expect(userBSaveFileProgress.statusCode).toBe(201);

      const userAGetFileProgress = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/books/files/${sharedEpub.bookFileId}/progress`,
        headers: authHeader(userA.accessToken),
      });
      expect(userAGetFileProgress.statusCode).toBe(200);
      expect(userAGetFileProgress.json()).toMatchObject({
        cfi: 'epubcfi(/6/8!/4/2/1:0)',
        percentage: 31.25,
      });

      const userBGetFileProgress = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/books/files/${sharedEpub.bookFileId}/progress`,
        headers: authHeader(userB.accessToken),
      });
      expect(userBGetFileProgress.statusCode).toBe(200);
      expect(userBGetFileProgress.json()).toMatchObject({
        cfi: 'epubcfi(/6/8!/4/2/1:1)',
        percentage: 75.5,
      });

      const manifestResponse = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/audiobooks/${sharedAudioA.bookId}/manifest`,
        headers: authHeader(userA.accessToken),
      });
      expect(manifestResponse.statusCode).toBe(200);
      const manifest = manifestResponse.json<AudiobookManifest>();
      const assetId = manifest.assets[0]!.assetId;

      const userASaveAudioProgress = await ctx.app.inject({
        method: 'PUT',
        url: `/api/v1/audiobooks/${sharedAudioA.bookId}/playback-state`,
        headers: authHeader(userA.accessToken),
        payload: {
          assetId,
          positionMs: 225_000,
          capturedAt: '2026-01-10T10:00:00.000Z',
          operationId: randomUUID(),
          baseRevision: 0,
          manifestRevision: manifest.revision,
        },
      });
      expect(userASaveAudioProgress.statusCode).toBe(200);

      const userBSaveAudioProgress = await ctx.app.inject({
        method: 'PUT',
        url: `/api/v1/audiobooks/${sharedAudioA.bookId}/playback-state`,
        headers: authHeader(userB.accessToken),
        payload: {
          assetId,
          positionMs: 444_000,
          capturedAt: '2026-01-10T10:01:00.000Z',
          operationId: randomUUID(),
          baseRevision: 0,
          manifestRevision: manifest.revision,
        },
      });
      expect(userBSaveAudioProgress.statusCode).toBe(200);

      const userAGetAudioProgress = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/audiobooks/${sharedAudioA.bookId}/playback-state`,
        headers: authHeader(userA.accessToken),
      });
      expect(userAGetAudioProgress.statusCode).toBe(200);
      expect(userAGetAudioProgress.json()).toMatchObject({
        assetId,
        percentage: 22.5,
        positionMs: 225_000,
        revision: 1,
        manifestRevision: manifest.revision,
      });

      const userBGetAudioProgress = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/audiobooks/${sharedAudioA.bookId}/playback-state`,
        headers: authHeader(userB.accessToken),
      });
      expect(userBGetAudioProgress.statusCode).toBe(200);
      expect(userBGetAudioProgress.json()).toMatchObject({
        assetId,
        percentage: 44.4,
        positionMs: 444_000,
        revision: 1,
        manifestRevision: manifest.revision,
      });
    });

    it('rejects asset IDs that do not belong to the audiobook', async () => {
      const [manifestAResponse, manifestBResponse] = await Promise.all([
        ctx.app.inject({
          method: 'GET',
          url: `/api/v1/audiobooks/${sharedAudioA.bookId}/manifest`,
          headers: authHeader(userA.accessToken),
        }),
        ctx.app.inject({
          method: 'GET',
          url: `/api/v1/audiobooks/${sharedAudioB.bookId}/manifest`,
          headers: authHeader(userA.accessToken),
        }),
      ]);
      expect(manifestAResponse.statusCode).toBe(200);
      expect(manifestBResponse.statusCode).toBe(200);
      const manifestA = manifestAResponse.json<AudiobookManifest>();
      const manifestB = manifestBResponse.json<AudiobookManifest>();
      const basePayload = {
        positionMs: 33_000,
        capturedAt: '2026-01-10T10:00:00.000Z',
        operationId: randomUUID(),
        baseRevision: 0,
        manifestRevision: manifestA.revision,
      };
      const crossBookResponse = await ctx.app.inject({
        method: 'PUT',
        url: `/api/v1/audiobooks/${sharedAudioA.bookId}/playback-state`,
        headers: authHeader(userA.accessToken),
        payload: {
          ...basePayload,
          assetId: manifestB.assets[0]!.assetId,
        },
      });
      expect(crossBookResponse.statusCode).toBe(400);

      const [hiddenFile] = await ctx.db
        .select({ publicId: schema.bookFiles.publicId })
        .from(schema.bookFiles)
        .where(eq(schema.bookFiles.id, hiddenAudio.bookFileId));
      const inaccessibleFileResponse = await ctx.app.inject({
        method: 'PUT',
        url: `/api/v1/audiobooks/${sharedAudioA.bookId}/playback-state`,
        headers: authHeader(userA.accessToken),
        payload: {
          ...basePayload,
          operationId: randomUUID(),
          assetId: `aud_${hiddenFile!.publicId}`,
        },
      });
      expect(inaccessibleFileResponse.statusCode).toBe(400);
    });
  });

  describe('reading sessions and inaccessible-library denial', () => {
    it('scopes reading session idempotency by user and preserves per-user aggregation', async () => {
      const sessionId = `reader-session-${randomUUID()}`;
      const payload = {
        sessionId,
        startedAt: '2026-01-10T10:00:00.000Z',
        endedAt: '2026-01-10T10:02:00.000Z',
        durationSeconds: 120,
        progressDelta: 12.5,
        endProgress: 28,
      };

      const userASessionResponse = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/files/${sharedEpub.bookFileId}/sessions`,
        headers: authHeader(userA.accessToken),
        payload,
      });
      expect(userASessionResponse.statusCode).toBe(204);

      const userBSessionResponse = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/files/${sharedEpub.bookFileId}/sessions`,
        headers: authHeader(userB.accessToken),
        payload,
      });
      expect(userBSessionResponse.statusCode).toBe(204);

      const duplicateUserASessionResponse = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/files/${sharedEpub.bookFileId}/sessions`,
        headers: authHeader(userA.accessToken),
        payload,
      });
      expect(duplicateUserASessionResponse.statusCode).toBe(204);

      const sessions = await ctx.db
        .select({
          userId: schema.readingSessions.userId,
          sessionId: schema.readingSessions.sessionId,
        })
        .from(schema.readingSessions)
        .where(eq(schema.readingSessions.sessionId, sessionId));

      expect(sessions).toHaveLength(2);
      expect(sessions.map((row) => row.userId).sort((a, b) => a - b)).toEqual([userA.userId, userB.userId].sort((a, b) => a - b));

      const dailyStats = await ctx.db
        .select({
          userId: schema.userReadingDailyStats.userId,
          sessionsCount: schema.userReadingDailyStats.sessionsCount,
          readingSeconds: schema.userReadingDailyStats.readingSeconds,
        })
        .from(schema.userReadingDailyStats)
        .where(
          and(
            eq(schema.userReadingDailyStats.libraryId, sharedLibrary.libraryId),
            inArray(schema.userReadingDailyStats.userId, [userA.userId, userB.userId]),
          ),
        );

      expect(dailyStats).toHaveLength(2);
      expect(dailyStats).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ userId: userA.userId, sessionsCount: 1, readingSeconds: 120 }),
          expect.objectContaining({ userId: userB.userId, sessionsCount: 1, readingSeconds: 120 }),
        ]),
      );
    });

    it('denies inaccessible reader state and conceals book existence', async () => {
      const bookmarkResponse = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/books/${sharedEpub.bookId}/bookmarks`,
        headers: authHeader(outsider.accessToken),
      });
      expect(bookmarkResponse.statusCode).toBe(404);

      const annotationResponse = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/books/${sharedEpub.bookId}/annotations`,
        headers: authHeader(outsider.accessToken),
      });
      expect(annotationResponse.statusCode).toBe(404);

      const preferenceResponse = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/reader/preferences/${sharedEpub.bookFileId}`,
        headers: authHeader(outsider.accessToken),
      });
      expect(preferenceResponse.statusCode).toBe(403);

      const progressResponse = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/files/${sharedEpub.bookFileId}/progress`,
        headers: authHeader(outsider.accessToken),
        payload: {
          cfi: 'epubcfi(/6/8!/4/2/1:0)',
          percentage: 12,
        },
      });
      expect(progressResponse.statusCode).toBe(403);

      const sessionResponse = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/files/${sharedEpub.bookFileId}/sessions`,
        headers: authHeader(outsider.accessToken),
        payload: {
          sessionId: `outsider-${randomUUID()}`,
          startedAt: '2026-02-01T12:00:00.000Z',
          endedAt: '2026-02-01T12:01:00.000Z',
          durationSeconds: 60,
          progressDelta: 2,
          endProgress: 10,
        },
      });
      expect(sessionResponse.statusCode).toBe(403);

      const audioProgressResponse = await ctx.app.inject({
        method: 'PUT',
        url: `/api/v1/audiobooks/${sharedAudioA.bookId}/playback-state`,
        headers: authHeader(outsider.accessToken),
        payload: {
          assetId: `aud_${randomUUID()}`,
          positionMs: 50_000,
          capturedAt: '2026-02-01T12:00:00.000Z',
          operationId: randomUUID(),
          baseRevision: 0,
          manifestRevision: '0'.repeat(64),
        },
      });
      expect(audioProgressResponse.statusCode).toBe(404);
    });
  });

  describe('custom page colours', () => {
    const THEMES = '/api/v1/reader/custom-themes';
    const DEFAULTS = '/api/v1/reader/defaults';
    const theme = (name: string) => ({ name, bg: '#f4efe4', fg: '#2b2620', link: '#1f5f8b', highlight: '#ffd54f' });
    const as = (user: TestUserSession) => authHeader(user.accessToken);
    const patchThemes = (user: TestUserSession, payload: Record<string, unknown>) =>
      ctx.app.inject({ method: 'PATCH', url: THEMES, headers: as(user), payload });
    const listOf = async (user: TestUserSession) =>
      (await ctx.app.inject({ method: 'GET', url: THEMES, headers: as(user) })).json<{ themes: { id: string; name: string }[] }>().themes;
    const resetUserA = async () => {
      await ctx.db.delete(schema.readerCustomThemes).where(eq(schema.readerCustomThemes.userId, userA.userId));
      await ctx.db.delete(schema.readerCustomThemeSets).where(eq(schema.readerCustomThemeSets.userId, userA.userId));
      await ctx.db.delete(schema.readerDefaultPreferences).where(eq(schema.readerDefaultPreferences.userId, userA.userId));
      await ctx.db.delete(schema.readerDefaultClocks).where(eq(schema.readerDefaultClocks.userId, userA.userId));
    };

    beforeEach(resetUserA);

    it('keeps the themes two devices add, keeps them per user, and answers with what it kept', async () => {
      const t = Date.now();
      const first = await patchThemes(userA, { set: { 'a-1': theme('Calm') }, times: { 'a-1': t - 2_000 }, createOnly: ['a-1'] });
      expect(first.statusCode).toBe(200);
      expect(first.headers['x-server-time']).toBeDefined();
      expect(first.json()).toEqual({ settings: { 'a-1': { id: 'a-1', ...theme('Calm') } }, refused: [] });
      await patchThemes(userA, { set: { 'b-1': theme('Night') }, times: { 'b-1': t - 3_000 }, createOnly: ['b-1'] });
      expect((await listOf(userA)).map((item) => item.id)).toEqual(['a-1', 'b-1']);
      expect(await listOf(userB)).toEqual([]);
    });

    it('never lets two adds at once go past twelve themes', async () => {
      const t = Date.now();
      for (let i = 0; i < 11; i++)
        await patchThemes(userA, { set: { [`t-${i}`]: theme(`T${i}`) }, times: { [`t-${i}`]: t - 5_000 }, createOnly: [`t-${i}`] });
      const both = await Promise.all(
        ['x-1', 'x-2'].map((id) => patchThemes(userA, { set: { [id]: theme(id) }, times: { [id]: t - 1_000 }, createOnly: [id] })),
      );
      expect(both.map((answer) => answer.statusCode)).toEqual([200, 200]);
      expect(both.flatMap((answer) => answer.json<{ refused: string[] }>().refused)).toHaveLength(1);
      expect(await listOf(userA)).toHaveLength(12);
    });

    it('moves the list kept in the account defaults once, and never brings back what was deleted', async () => {
      await ctx.db.insert(schema.readerDefaultPreferences).values({
        userId: userA.userId,
        formatGroup: 'epub',
        settings: { ...EPUB_READER_DEFAULTS, customThemes: [{ id: 'old-1', ...theme('Old') }] },
        updatedAt: new Date(Date.now() - 60_000),
      });
      expect((await listOf(userA)).map((item) => item.id)).toEqual(['old-1']);
      await patchThemes(userA, { unset: ['old-1'], times: { 'old-1': Date.now() - 1_000 } });
      expect(await listOf(userA)).toEqual([]);
      await ctx.db.delete(schema.readerCustomThemes).where(eq(schema.readerCustomThemes.userId, userA.userId));
      expect(await listOf(userA)).toEqual([]);
    });

    it('applies the whole list an older client saves as a diff that deletes nothing and loses nothing', async () => {
      const t = Date.now();
      await patchThemes(userA, {
        set: { 'a-1': theme('Calm'), 'b-1': theme('Night') },
        times: { 'a-1': t - 9_000, 'b-1': t - 9_000 },
        createOnly: ['a-1', 'b-1'],
      });
      await patchThemes(userA, { unset: ['b-1'], times: { 'b-1': t - 8_000 } });
      const put = await ctx.app.inject({
        method: 'PUT',
        url: `${DEFAULTS}/epub`,
        headers: as(userA),
        payload: {
          settings: {
            ...EPUB_READER_DEFAULTS,
            customThemes: [
              { id: 'b-1', ...theme('Night') },
              { id: 'c-1', ...theme('Sand') },
            ],
          },
        },
      });
      expect(put.statusCode).toBe(204);
      expect((await listOf(userA)).map((item) => item.id)).toEqual(['a-1', 'c-1']);
      await ctx.app.inject({ method: 'PUT', url: `${DEFAULTS}/epub`, headers: as(userA), payload: { settings: { ...EPUB_READER_DEFAULTS } } });
      expect((await listOf(userA)).map((item) => item.id)).toEqual(['a-1', 'c-1']);
    });

    it('shows the list in every account defaults answer, and a reset of the defaults keeps it', async () => {
      const t = Date.now();
      await patchThemes(userA, { set: { 'a-1': theme('Calm') }, times: { 'a-1': t - 5_000 }, createOnly: ['a-1'] });
      const all = (await ctx.app.inject({ method: 'GET', url: DEFAULTS, headers: as(userA) })).json<Record<string, Record<string, unknown>>>();
      expect(all.epub?.customThemes).toEqual([{ id: 'a-1', ...theme('Calm') }]);
      const patched = await ctx.app.inject({
        method: 'PATCH',
        url: `${DEFAULTS}/epub`,
        headers: as(userA),
        payload: { set: { fontSize: 22 }, times: { fontSize: t - 1_000 } },
      });
      expect(patched.json<{ settings: Record<string, unknown> }>().settings.customThemes).toEqual([{ id: 'a-1', ...theme('Calm') }]);
      const reset = await ctx.app.inject({ method: 'DELETE', url: `${DEFAULTS}/epub?changedAt=${t}`, headers: as(userA) });
      expect(reset.json<{ settings: Record<string, unknown> }>().settings.customThemes).toEqual([{ id: 'a-1', ...theme('Calm') }]);
      expect((await listOf(userA)).map((item) => item.id)).toEqual(['a-1']);
    });

    it('saves the account defaults and the themes at the same moment without either waiting forever', async () => {
      const t = Date.now();
      const answers = await Promise.all([
        ctx.app.inject({
          method: 'PATCH',
          url: `${DEFAULTS}/epub`,
          headers: as(userA),
          payload: { set: { lineHeight: 1.7 }, times: { lineHeight: t - 500 } },
        }),
        patchThemes(userA, { set: { 'a-1': theme('Calm') }, times: { 'a-1': t - 500 }, createOnly: ['a-1'] }),
        ctx.app.inject({
          method: 'PATCH',
          url: `${DEFAULTS}/epub`,
          headers: as(userA),
          payload: { set: { fontSize: 19 }, times: { fontSize: t - 400 } },
        }),
      ]);
      expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200, 200]);
    });

    it('keeps page colours off a book: a book save carrying them stores none', async () => {
      const url = `/api/v1/reader/preferences/${sharedEpub.bookFileId}`;
      const saved = await ctx.app.inject({
        method: 'PATCH',
        url,
        headers: as(userA),
        payload: {
          set: { fontSize: 21, customThemes: [{ id: 'z-1', ...theme('Book') }] },
          times: { fontSize: Date.now() - 100, customThemes: Date.now() - 100 },
        },
      });
      expect(saved.statusCode).toBe(200);
      expect(saved.json<{ settings: Record<string, unknown> }>().settings).not.toHaveProperty('customThemes');
      expect(await listOf(userA)).toEqual([]);
    });
  });

  describe('reader settings saved out of order', () => {
    const now = () => Date.now();
    const bookUrl = () => `/api/v1/reader/preferences/${sharedEpub.bookFileId}`;
    const patchBook = (payload: Record<string, unknown>) =>
      ctx.app.inject({ method: 'PATCH', url: bookUrl(), headers: authHeader(userA.accessToken), payload });
    const bookSettings = async () =>
      (await ctx.app.inject({ method: 'GET', url: bookUrl(), headers: authHeader(userA.accessToken) })).json<{ settings: unknown }>().settings;

    it('keeps the newer change when the older one arrives last, and answers a timed save with what it kept', async () => {
      const t = now();
      expect((await patchBook({ set: { fontSize: 26 }, times: { fontSize: t - 1_000 } })).json()).toEqual({ settings: { fontSize: 26 } });
      const late = await patchBook({ set: { fontSize: 22 }, times: { fontSize: t - 5_000 } });
      expect(late.statusCode).toBe(200);
      expect(late.headers['x-server-time']).toBeDefined();
      expect(late.json()).toEqual({ settings: { fontSize: 26 } });
      expect(await bookSettings()).toEqual({ fontSize: 26 });
    });

    it('does not let an older reset wipe a newer change, and lets a newer one wipe it', async () => {
      const t = now();
      await patchBook({ set: { lineHeight: 2 }, times: { lineHeight: t - 1_000 } });
      const older = await ctx.app.inject({ method: 'DELETE', url: `${bookUrl()}?changedAt=${t - 5_000}`, headers: authHeader(userA.accessToken) });
      // A timed reset is answered with what the server kept.
      expect(older.statusCode).toBe(200);
      expect(older.json()).toEqual({ settings: { lineHeight: 2 } });
      expect(await bookSettings()).toEqual({ lineHeight: 2 });
      await ctx.app.inject({ method: 'DELETE', url: `${bookUrl()}?changedAt=${t - 500}`, headers: authHeader(userA.accessToken) });
      expect(await bookSettings()).toBeNull();
      await patchBook({ set: { lineHeight: 1.8 }, times: { lineHeight: t - 800 } });
      expect(await bookSettings()).toBeNull();
    });

    it('keeps the newest of many saves sent at once, in any order', async () => {
      const t = now();
      const times = Array.from({ length: 12 }, (_, index) => t - 12_000 + index * 1_000).sort(() => Math.random() - 0.5);
      await Promise.all(times.map((time) => patchBook({ set: { fontSize: 10 + (time - (t - 12_000)) / 1_000 }, times: { fontSize: time } })));
      expect(await bookSettings()).toEqual({ fontSize: 21 });
    });

    it('lets a reset sent at the same moment as an older first save win, though neither row existed', async () => {
      const t = now();
      for (let round = 0; round < 5; round++) {
        await resetReaderState(ctx);
        await Promise.all([
          patchBook({ set: { fontSize: 18 }, times: { fontSize: t - 2_000 } }),
          ctx.app.inject({ method: 'DELETE', url: `${bookUrl()}?changedAt=${t - 1_000}`, headers: authHeader(userA.accessToken) }),
        ]);
        expect(await bookSettings()).toBeNull();
      }
    });

    it('lets a client that sends no times win by arrival, as before', async () => {
      const t = now();
      await patchBook({ set: { fontSize: 26 }, times: { fontSize: t } });
      const untimed = await patchBook({ set: { fontSize: 18 } });
      expect(untimed.statusCode).toBe(204);
      expect(await bookSettings()).toEqual({ fontSize: 18 });
    });

    it('moves times stamped on a device clock that is an hour slow', async () => {
      const t = now();
      await patchBook({ set: { fontSize: 26 }, times: { fontSize: t - 1_000 } });
      const slow = t - 3_600_000;
      const fromSlowDevice = await ctx.app.inject({
        method: 'PATCH',
        url: bookUrl(),
        headers: { ...authHeader(userA.accessToken), 'x-sent-at': String(slow) },
        payload: { set: { fontSize: 30 }, times: { fontSize: slow - 100 } },
      });
      expect(fromSlowDevice.json()).toEqual({ settings: { fontSize: 30 } });
    });

    it('stores a full save from an older client as sent, and keeps default settings a full object for a patch', async () => {
      const t = now();
      const patched = await ctx.app.inject({
        method: 'PATCH',
        url: '/api/v1/reader/defaults/epub',
        headers: authHeader(userA.accessToken),
        payload: { set: { fontSize: 20 }, times: { fontSize: t - 1_000 } },
      });
      expect(patched.statusCode).toBe(200);
      expect(patched.json<{ settings: Record<string, unknown> }>().settings).toMatchObject({ ...EPUB_READER_DEFAULTS_WITHOUT_COMFORT, fontSize: 20 });
      const older = await ctx.app.inject({
        method: 'PATCH',
        url: '/api/v1/reader/defaults/epub',
        headers: authHeader(userA.accessToken),
        payload: { set: { fontSize: 14 }, times: { fontSize: t - 5_000 } },
      });
      expect(older.json<{ settings: Record<string, unknown> }>().settings).toMatchObject({ fontSize: 20 });
    });

    it('resets with any other query parameter an older client adds, and answers a timed reset with what it kept', async () => {
      const t = now();
      await patchBook({ set: { lineHeight: 2 }, times: { lineHeight: t - 1_000 } });
      const untimed = await ctx.app.inject({ method: 'DELETE', url: `${bookUrl()}?_=12345`, headers: authHeader(userA.accessToken) });
      expect(untimed.statusCode).toBe(204);
      expect(await bookSettings()).toBeNull();

      await patchBook({ set: { lineHeight: 2 }, times: { lineHeight: now() } });
      const older = await ctx.app.inject({ method: 'DELETE', url: `${bookUrl()}?changedAt=${t - 5_000}`, headers: authHeader(userA.accessToken) });
      expect(older.statusCode).toBe(200);
      expect(older.json()).toEqual({ settings: { lineHeight: 2 } });
    });

    it('refuses times that do not match the changed settings', async () => {
      const missing = await patchBook({ set: { fontSize: 20, lineHeight: 2 }, times: { fontSize: now() } });
      expect(missing.statusCode).toBe(400);
      const fraction = await patchBook({ set: { fontSize: 20 }, times: { fontSize: 1.5 } });
      expect(fraction.statusCode).toBe(400);
      const badClock = await ctx.app.inject({
        method: 'PATCH',
        url: bookUrl(),
        headers: { ...authHeader(userA.accessToken), 'x-sent-at': 'soon' },
        payload: { set: { fontSize: 20 }, times: { fontSize: now() } },
      });
      expect(badClock.statusCode).toBe(400);
      expect(await bookSettings()).toBeNull();
    });
  });

  describe('representative validation contract', () => {
    it('rejects invalid payloads across reader-state endpoint families with 400', async () => {
      const invalidBookmark = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/${sharedEpub.bookId}/bookmarks`,
        headers: authHeader(userA.accessToken),
        payload: {
          title: 'Missing location',
        },
      });
      expect(invalidBookmark.statusCode).toBe(400);

      const invalidAnnotation = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/${sharedEpub.bookId}/annotations`,
        headers: authHeader(userA.accessToken),
        payload: {
          cfi: 'epubcfi(/6/2!/4)',
          text: 'Invalid style payload',
          style: 'invalid-style',
        },
      });
      expect(invalidAnnotation.statusCode).toBe(400);

      const invalidPreference = await ctx.app.inject({
        method: 'PUT',
        url: `/api/v1/reader/preferences/${sharedEpub.bookFileId}`,
        headers: authHeader(userA.accessToken),
        payload: {
          settings: {
            unknownKey: true,
          },
        },
      });
      expect(invalidPreference.statusCode).toBe(400);

      const invalidProgress = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/files/${sharedEpub.bookFileId}/progress`,
        headers: authHeader(userA.accessToken),
        payload: {
          cfi: 'epubcfi(/6/2!/4)',
          percentage: 120,
        },
      });
      expect(invalidProgress.statusCode).toBe(400);

      const invalidAudioProgress = await ctx.app.inject({
        method: 'PUT',
        url: `/api/v1/audiobooks/${sharedAudioA.bookId}/playback-state`,
        headers: authHeader(userA.accessToken),
        payload: {
          assetId: 'invalid',
          positionMs: -1,
          capturedAt: 'not-a-date',
          operationId: 'invalid',
          baseRevision: -1,
          manifestRevision: 'invalid',
        },
      });
      expect(invalidAudioProgress.statusCode).toBe(400);

      const invalidSession = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/files/${sharedEpub.bookFileId}/sessions`,
        headers: authHeader(userA.accessToken),
        payload: {
          sessionId: `invalid-${randomUUID()}`,
          startedAt: '2026-01-10T10:02:00.000Z',
          endedAt: '2026-01-10T10:00:00.000Z',
          durationSeconds: 120,
          progressDelta: 4,
          endProgress: 10,
        },
      });
      expect(invalidSession.statusCode).toBe(400);
    });
  });
});

/** The built-in epub defaults a first patch folds under a defaults row, read-along keys left out. */
const EPUB_READER_DEFAULTS_WITHOUT_COMFORT = Object.fromEntries(
  Object.entries(EPUB_READER_DEFAULTS).filter(([key]) => !(EPUB_COMFORT_KEYS as readonly string[]).includes(key)),
);

async function resetReaderState(ctx: ReaderStateIsolationE2EContext): Promise<void> {
  await Promise.all([
    ctx.db.delete(schema.readingSessions),
    ctx.db.delete(schema.userReadingDailyStats),
    ctx.db.delete(schema.readingProgress),
    ctx.db.delete(schema.audiobookProgress),
    ctx.db.delete(schema.bookmarks),
    ctx.db.delete(schema.annotations),
    ctx.db.delete(schema.readerPreferences),
    ctx.db.delete(schema.readerDefaultPreferences),
    ctx.db.delete(schema.readerPreferenceClocks),
    ctx.db.delete(schema.readerDefaultClocks),
    ctx.db.delete(schema.userBookStatus),
  ]);
}
