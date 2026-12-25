import { randomUUID } from 'crypto';
import { join } from 'path';

import { and, eq, sql } from 'drizzle-orm';
import {
  Permission,
  PROGRESS_SUPERSEDED_ERROR_CODE,
  type AudiobookManifest,
  type AudiobookPlaybackState,
  type ReadingProgressWriteResponse,
  type SessionDeletionPreview,
} from '@bookorbit/types';

import * as schema from '../src/db/schema';
import { AudiobookEbookProgressSyncService } from '../src/modules/book/audiobook-ebook-progress-sync.service';
import { KoboDeliveryService } from '../src/modules/kobo/services/kobo-delivery.service';
import { KoboProgressBridgeService } from '../src/modules/kobo/services/kobo-progress-bridge.service';
import { PositionConverterService } from '../src/modules/position-converter/position-converter.service';
import { AUDIO_SECONDS, SENTENCES, writeReadAlongEpub } from '../src/modules/reading-session/read-along-book.fixtures';
import { createPdfFixture, writeFixtureFile } from './e2e/reader-state-isolation/reader-state-isolation-fixture-builder';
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

/** Sentences nobody reads aloud in the second book, before the first spoken one and after the last. */
const FOREWORD = 5;
const NOTES = 10;

// The incident: the web reached 63.46%, then an iPhone session threw the book back to 30% on every
// half, before any save named its writer. Two sign-ins of one user stand for the two devices.
describe('Position of a book from its reading sessions (e2e)', { timeout: 120_000 }, () => {
  let ctx!: ReaderStateIsolationE2EContext;
  let epub!: LocatedBookFile;
  let withNotes!: LocatedBookFile;
  let pdf!: LocatedBookFile;
  let audioFileId = 0;
  let userId = 0;
  let web = '';
  let iphone = '';
  let neighbour = '';
  let outsider = '';
  let manifest!: AudiobookManifest;
  let notesManifest!: AudiobookManifest;
  let webSession = 0;
  let phoneSession = 0;

  beforeAll(async () => {
    ctx = await createReaderStateIsolationE2EContext();
    const library = await createLibraryWithFolder(ctx, { name: `session-position-${randomUUID()}` });
    const epubPath = join(library.folderPath, 'read-along.epub');
    await writeReadAlongEpub(epubPath);
    const notesPath = join(library.folderPath, 'with-notes.epub');
    await writeReadAlongEpub(notesPath, { before: FOREWORD, after: NOTES });
    const pdfPath = await createPdfFixture(library.folderPath, 'pages.pdf', 'Pages');
    await triggerAndWaitForLibraryScan(ctx, library.libraryId);
    epub = await locateBookByAbsolutePath(ctx, epubPath);
    withNotes = await locateBookByAbsolutePath(ctx, notesPath);
    pdf = await locateBookByAbsolutePath(ctx, pdfPath);

    audioFileId = await addAudio(library.folderPath, epub, 1);
    await addAudio(library.folderPath, withNotes, 2);

    const reader = await createUserAndLogin(ctx, { permissions: [Permission.KoreaderSync, Permission.KoboSync] });
    userId = reader.userId;
    web = reader.accessToken;
    iphone = (await loginForToken(ctx.app, reader.username, reader.password))!;
    const other = await createUserAndLogin(ctx);
    neighbour = other.accessToken;
    outsider = (await createUserAndLogin(ctx)).accessToken;
    await grantLibraryAccess(ctx, reader.userId, library.libraryId, 'viewer');
    await grantLibraryAccess(ctx, other.userId, library.libraryId, 'viewer');

    manifest = await manifestOf(epub);
    notesManifest = await manifestOf(withNotes);
  }, 120_000);

  afterAll(async () => {
    if (ctx) await closeReaderStateIsolationE2EContext(ctx);
  });

  async function addAudio(folder: string, book: LocatedBookFile, ino: number): Promise<number> {
    const relPath = `read-along-${ino}.m4b`;
    const audioPath = await writeFixtureFile(folder, relPath, 'audio');
    const [scanned] = await ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.id, book.bookFileId));
    const [audio] = await ctx.db
      .insert(schema.bookFiles)
      .values({
        bookId: book.bookId,
        libraryFolderId: scanned!.libraryFolderId,
        absolutePath: audioPath,
        relPath,
        ino: BigInt(ino),
        sizeBytes: 2048,
        format: 'm4b',
        role: 'content',
        durationSeconds: AUDIO_SECONDS,
      })
      .returning({ id: schema.bookFiles.id });
    // Twelve points of a narration this short would count as reading on. Without its length the guard
    // allows half a point, as it does on a real book.
    await ctx.db
      .update(schema.bookFiles)
      .set({ mediaOverlayAvailable: true, mediaOverlayDurationSeconds: null })
      .where(eq(schema.bookFiles.id, book.bookFileId));
    return audio!.id;
  }

  async function manifestOf(book: LocatedBookFile): Promise<AudiobookManifest> {
    const response = await ctx.app.inject({ method: 'GET', url: `/api/v1/audiobooks/${book.bookId}/manifest`, headers: authHeader(web) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<AudiobookManifest>();
  }

  async function insertSession(bookId: number, bookFileId: number, endProgress: number, endedAt: string, source: 'web' | 'ios'): Promise<number> {
    const [row] = await ctx.db
      .insert(schema.readingSessions)
      .values({
        userId,
        bookId,
        bookFileId,
        sessionId: randomUUID(),
        source,
        startedAt: new Date(new Date(endedAt).getTime() - 600_000),
        endedAt: new Date(endedAt),
        durationSeconds: 600,
        progressDelta: 1,
        endProgress,
      })
      .returning({ id: schema.readingSessions.id });
    return row!.id;
  }

  beforeEach(async () => {
    await ctx.db.delete(schema.audiobookProgress).where(eq(schema.audiobookProgress.userId, userId));
    await ctx.db.delete(schema.readingProgress).where(eq(schema.readingProgress.userId, userId));
    await ctx.db.delete(schema.readingSessions).where(eq(schema.readingSessions.userId, userId));
    webSession = await insertSession(epub.bookId, epub.bookFileId, 63.46, '2026-12-22T21:00:00.000Z', 'web');
    phoneSession = await insertSession(epub.bookId, audioFileId, 30, '2026-12-23T16:14:00.000Z', 'ios');
    const phoneStamp = new Date('2026-12-23T16:14:27.000Z');
    await ctx.db.insert(schema.readingProgress).values({
      userId,
      bookFileId: epub.bookFileId,
      percentage: 30,
      narrationPercentage: 30,
      updatedAt: phoneStamp,
      textUpdatedAt: phoneStamp,
      narrationUpdatedAt: phoneStamp,
    });
    await ctx.db.insert(schema.audiobookProgress).values({
      userId,
      bookId: epub.bookId,
      currentFileId: audioFileId,
      positionSeconds: 300,
      percentage: 30,
      revision: 8,
      capturedAt: phoneStamp,
      updatedAt: phoneStamp,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const route = (sessionId: number, action: string, bookId = epub.bookId) => `/api/v1/books/${bookId}/sessions/${sessionId}/${action}`;
  const post = (token: string, url: string) => ctx.app.inject({ method: 'POST', url, headers: authHeader(token) });
  const get = (token: string, url: string) => ctx.app.inject({ method: 'GET', url, headers: authHeader(token) });

  async function stored(book = epub) {
    const [text] = await ctx.db
      .select()
      .from(schema.readingProgress)
      .where(and(eq(schema.readingProgress.userId, userId), eq(schema.readingProgress.bookFileId, book.bookFileId)));
    const [audio] = await ctx.db
      .select()
      .from(schema.audiobookProgress)
      .where(and(eq(schema.audiobookProgress.userId, userId), eq(schema.audiobookProgress.bookId, book.bookId)));
    const sessions = await ctx.db
      .select({ id: schema.readingSessions.id })
      .from(schema.readingSessions)
      .where(eq(schema.readingSessions.userId, userId))
      .orderBy(schema.readingSessions.id);
    return { text: text!, audio: audio!, sessionIds: sessions.map((session) => session.id) };
  }

  const putPlayback = (token: string, positionMs: number, baseRevision: number) =>
    ctx.app.inject({
      method: 'PUT',
      url: `/api/v1/audiobooks/${epub.bookId}/playback-state`,
      headers: authHeader(token),
      payload: {
        assetId: manifest.assets[0]!.assetId,
        positionMs,
        capturedAt: new Date().toISOString(),
        operationId: randomUUID(),
        baseRevision,
        manifestRevision: manifest.revision,
      },
    });

  const putText = async (token: string, percentage: number) => {
    const write = { fileId: epub.bookFileId, kind: 'text', percentage, text: { cfi: null } };
    return putProgress(token, write);
  };

  const putNarration = (token: string, percentage: number, sentence = percentage) =>
    putProgress(token, {
      fileId: epub.bookFileId,
      kind: 'narration',
      percentage,
      narration: { fragment: `OPS/ch1.xhtml#s${Math.floor(sentence)}`, sectionIndex: 0 },
    });

  const putProgress = async (token: string, write: Record<string, unknown>) => {
    const response = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/reading-progress',
      headers: authHeader(token),
      payload: { writes: [write] },
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<ReadingProgressWriteResponse>().results[0]!.status;
  };

  /** Lets `during` run once the earlier place is worked out, before anything is written. */
  function whilePlacing(during: () => Promise<void>) {
    const sync = ctx.app.get(AudiobookEbookProgressSyncService);
    const place = sync.placeChosenPosition.bind(sync);
    vi.spyOn(sync, 'placeChosenPosition').mockImplementation(async (params) => {
      const places = await place(params);
      await during();
      return places;
    });
  }

  function expectAtWebSession({ text, audio }: Awaited<ReturnType<typeof stored>>) {
    expect(text.percentage).toBeCloseTo(63.46, 2);
    expect(text.cfi).toMatch(/^epubcfi\(/);
    expect(text.mediaOverlayFragment).toBe('OPS/ch1.xhtml#s63');
    expect(text.narrationPercentage).toBeCloseTo(63.46, 2);
    expect(audio.percentage).toBeCloseTo(67.05, 1);
    expect(audio.revision).toBe(9);
    expect(text.textWrittenBy).toMatch(/^session:\d+$/);
    expect(text.narrationWrittenBy).toBe(text.textWrittenBy);
    expect(audio.writtenBy).toBe(text.textWrittenBy);
    expect(text.narrationUpdatedAt).toEqual(text.textUpdatedAt);
    expect(audio.updatedAt).toEqual(text.textUpdatedAt);
  }

  it('goes back to 63.46 of the text and 67.05 of the audio when the phone session is deleted', async () => {
    const preview = await get(web, route(phoneSession, 'deletion'));
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json<SessionDeletionPreview>()).toMatchObject({ holdsPosition: true, previous: { sessionId: webSession } });

    const restored = await post(web, route(phoneSession, 'delete-and-restore'));

    expect(restored.statusCode, restored.body).toBe(200);
    expect(restored.json()).toMatchObject({ fileId: epub.bookFileId, moved: ['text', 'narration', 'audio'], left: [] });
    const after = await stored();
    expectAtWebSession(after);
    expect(after.sessionIds).toEqual([webSession]);
  });

  it('goes to the same place from the continue button and keeps both sessions', async () => {
    const moved = await post(web, route(webSession, 'continue'));

    expect(moved.statusCode, moved.body).toBe(200);
    const after = await stored();
    expectAtWebSession(after);
    expect(after.sessionIds).toEqual([webSession, phoneSession]);
    expect((await get(web, route(phoneSession, 'deletion'))).json()).toEqual({ holdsPosition: false, previous: null });
  });

  it("lets another sign-in's player save the narration right after, on the text scale it sends", async () => {
    expect((await post(web, route(webSession, 'continue'))).statusCode).toBe(200);

    expect(await putNarration(iphone, 63.45)).toBe('saved');
  });

  it('does not bring back a position that was cleared while the earlier place is worked out', async () => {
    whilePlacing(async () => {
      await ctx.db.delete(schema.readingProgress).where(eq(schema.readingProgress.userId, userId));
    });

    expect((await post(web, route(phoneSession, 'delete-and-restore'))).statusCode).toBe(409);

    const after = await stored();
    expect(after.text).toBeUndefined();
    expect(after.audio).toMatchObject({ percentage: 30, revision: 8 });
    expect(after.sessionIds).toEqual([webSession, phoneSession]);
  });

  it('moves a PDF by its percentage and forgets the old page', async () => {
    const session = await insertSession(pdf.bookId, pdf.bookFileId, 40, '2026-12-21T21:00:00.000Z', 'web');
    await ctx.db.insert(schema.readingProgress).values({ userId, bookFileId: pdf.bookFileId, percentage: 80, pageNumber: 8 });

    const moved = await post(web, route(session, 'continue', pdf.bookId));

    expect(moved.statusCode, moved.body).toBe(200);
    const [row] = await ctx.db
      .select()
      .from(schema.readingProgress)
      .where(and(eq(schema.readingProgress.userId, userId), eq(schema.readingProgress.bookFileId, pdf.bookFileId)));
    expect(row).toMatchObject({ percentage: 40, pageNumber: null });
  });

  it.each(['continue', 'delete-and-restore'])('moves nothing and deletes nothing when one half cannot be written (%s)', async (action) => {
    const before = await stored();
    await ctx.db.execute(sql`alter table audiobook_progress add constraint session_position_refuses_audio check (percentage < 40) not valid`);
    try {
      const response = await post(web, route(action === 'continue' ? webSession : phoneSession, action));
      expect(response.statusCode).toBe(500);
    } finally {
      await ctx.db.execute(sql`alter table audiobook_progress drop constraint session_position_refuses_audio`);
    }
    expect(await stored()).toEqual(before);
  });

  it.each(['neighbour', 'outsider'])("refuses another user's session (%s)", async (who) => {
    const token = who === 'neighbour' ? neighbour : outsider;
    const before = await stored();

    expect((await post(token, route(webSession, 'continue'))).statusCode).toBe(404);
    expect((await get(token, route(phoneSession, 'deletion'))).statusCode).toBe(404);
    // A session that is not the newest of the one asking holds no position: 409, as for their own.
    expect((await post(token, route(phoneSession, 'delete-and-restore'))).statusCode).toBe(who === 'neighbour' ? 409 : 404);

    expect(await stored()).toEqual(before);
  });

  it('gives way to a save that lands while the earlier place is worked out', async () => {
    whilePlacing(async () => {
      const response = await putPlayback(iphone, 310_000, 8);
      expect(response.statusCode, response.body).toBe(200);
    });

    expect((await post(web, route(phoneSession, 'delete-and-restore'))).statusCode).toBe(409);

    const after = await stored();
    expect(after.audio).toMatchObject({ percentage: 31, revision: 9 });
    expect(after.text.percentage).not.toBeCloseTo(63.46, 1);
    expect(after.sessionIds).toEqual([webSession, phoneSession]);
  });

  it('is not held up by a save from an old revision, which is refused before and after', async () => {
    let during = 0;
    whilePlacing(async () => {
      during = (await putPlayback(iphone, 297_500, 7)).statusCode;
    });

    expect((await post(web, route(phoneSession, 'delete-and-restore'))).statusCode).toBe(200);

    expect(during).toBe(409);
    expect((await putPlayback(iphone, 297_500, 8)).statusCode).toBe(409);
    expectAtWebSession(await stored());
  });

  it('is not thrown back by a second sign-in that sends 30 on every half afterwards', async () => {
    expect((await post(web, route(phoneSession, 'delete-and-restore'))).statusCode).toBe(200);

    expect(await putText(iphone, 30)).toBe('superseded');
    expect(await putNarration(iphone, 30)).toBe('superseded');
    const current = (await get(iphone, `/api/v1/audiobooks/${epub.bookId}/playback-state`)).json<AudiobookPlaybackState>();
    const resent = await putPlayback(iphone, 300_000, current.revision);
    expect(resent.statusCode).toBe(409);
    expect(resent.json()).toMatchObject({ errorCode: PROGRESS_SUPERSEDED_ERROR_CODE });

    expectAtWebSession(await stored());
  });

  describe('one place counted two ways: 63 of the text, 67 of the audio', () => {
    const SPOKEN_MS = 671_000;

    beforeEach(async () => {
      expect((await putPlayback(iphone, SPOKEN_MS, 8)).statusCode).toBe(200);
    });

    it('stores listening as a share of the text, so reading on from another sign-in lands', async () => {
      const { text, audio } = await stored();
      expect(audio.percentage).toBeCloseTo(67.1, 1);
      expect(Math.abs(text.percentage - 63)).toBeLessThan(0.6);
      expect(text.narrationPercentage).toBe(text.percentage);

      expect(await putNarration(web, 63.45)).toBe('saved');
      expect(await putText(web, 63.4)).toBe('saved');
    });

    it('lets listening go on from another sign-in after reading', async () => {
      expect(await putNarration(web, 63.45)).toBe('saved');
      const { audio } = await stored();

      expect((await putPlayback(iphone, SPOKEN_MS + 2000, audio.revision)).statusCode).toBe(200);
    });

    it('stores the narration of an app that counts the audio as a share of the text', async () => {
      expect(await putNarration(iphone, 67.05, 63)).toBe('saved');

      expect(Math.abs((await stored()).text.narrationPercentage! - 63)).toBeLessThan(0.6);
      expect(await putNarration(web, 63.45)).toBe('saved');
    });

    it('is not held up by a row stored as a share of the audio, and still refuses an old place', async () => {
      await ctx.db
        .update(schema.readingProgress)
        .set({ percentage: 67.05, narrationPercentage: 67.05 })
        .where(eq(schema.readingProgress.userId, userId));

      expect(await putNarration(web, 30)).toBe('superseded');
      expect(await putText(web, 30)).toBe('superseded');
      expect(await putNarration(web, 63.45)).toBe('saved');
      expect(await putText(web, 63.4)).toBe('saved');
      expect(Math.abs((await stored()).text.narrationPercentage! - 63)).toBeLessThan(0.6);
    });

    it('gives KOReader the share of the text, and moves every half to the page it sends', async () => {
      const headers = { 'x-auth-user': `scale-${userId}`, 'x-auth-key': 'KoreaderScale123' };
      const credentials = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/koreader/credentials',
        headers: authHeader(web),
        payload: { username: headers['x-auth-user'], password: headers['x-auth-key'] },
      });
      expect(credentials.statusCode, credentials.body).toBeLessThan(300);
      const [file] = await ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.id, epub.bookFileId));
      const url = '/api/v1/koreader/syncs/progress';

      const pulled = await ctx.app.inject({ method: 'GET', url: `${url}/${file!.fileHash}`, headers });
      expect(pulled.statusCode, pulled.body).toBe(200);
      const { percentage, progress } = pulled.json<{ percentage: number; progress: string }>();
      expect(Math.abs(percentage - 0.63)).toBeLessThan(0.006);

      const further = progress.replace('span[64]', 'span[81]');
      expect(further).not.toBe(progress);
      const pushed = await ctx.app.inject({
        method: 'PUT',
        url,
        headers,
        payload: { document: file!.fileHash, percentage: 0.8, progress: further, device: 'Kindle', device_id: 'scale-kindle' },
      });
      expect(pushed.statusCode, pushed.body).toBe(200);

      // The 81st sentence starts at 822 of 1000 seconds: every half is there, each on its own scale.
      const { text, audio } = await stored();
      expect(text.percentage).toBeCloseTo(80, 1);
      expect(text.mediaOverlayFragment).toBe('OPS/ch1.xhtml#s80');
      expect(text.narrationPercentage).toBeCloseTo(80, 1);
      expect(audio.percentage).toBeCloseTo(82.2, 0);
    });
  });

  it('keeps a text place without a location when narration goes on behind it', async () => {
    await ctx.db
      .update(schema.readingProgress)
      .set({ percentage: 80, cfi: null, textWrittenBy: null })
      .where(eq(schema.readingProgress.userId, userId));

    expect(await putNarration(web, 40)).toBe('saved');

    expect(await putNarration(web, 41)).toBe('saved');

    const { text } = await stored();
    expect(text).toMatchObject({ percentage: 80, cfi: null });
    expect(Math.abs(text.narrationPercentage! - 41)).toBeLessThan(0.6);
  });

  describe('a book whose audio starts after its text and ends before it', () => {
    const LAST = SENTENCES - 1;
    const shareOf = (sentence: number) => ((FOREWORD + sentence) / (FOREWORD + SENTENCES + NOTES)) * 100;
    const cfiOf = (sentence: number, character = 0) => `epubcfi(/6/2!/4/2/${2 * (FOREWORD + sentence + 1)}/1:${character})`;

    const listenTo = async (token: string, positionMs: number) => {
      const response = await ctx.app.inject({
        method: 'PUT',
        url: `/api/v1/audiobooks/${withNotes.bookId}/playback-state`,
        headers: authHeader(token),
        payload: {
          assetId: notesManifest.assets[0]!.assetId,
          positionMs,
          capturedAt: new Date().toISOString(),
          operationId: randomUUID(),
          baseRevision: (await stored(withNotes)).audio?.revision ?? 0,
          manifestRevision: notesManifest.revision,
        },
      });
      expect(response.statusCode, response.body).toBe(200);
    };
    const narrate = (token: string, sentence: number, asSent: { percentage?: number; seconds?: number } = {}) =>
      putProgress(token, {
        fileId: withNotes.bookFileId,
        kind: 'narration',
        percentage: asSent.percentage ?? shareOf(sentence),
        narration: { fragment: `OPS/ch1.xhtml#s${sentence}`, sectionIndex: 0, ...(asSent.seconds != null ? { seconds: asSent.seconds } : {}) },
      });
    const read = (token: string, sentence: number, character = 0) =>
      putProgress(token, {
        fileId: withNotes.bookFileId,
        kind: 'text',
        percentage: shareOf(sentence + character / 25),
        text: { cfi: cfiOf(sentence, character) },
      });

    it.each([
      ['the audiobook player', () => listenTo(iphone, 0)],
      ['the read-along on the web', () => narrate(web, 0)],
      ['an app that counts the audio', () => narrate(iphone, 0, { percentage: 0, seconds: 0 })],
    ])('stands at the first spoken sentence, behind the foreword, when %s starts the book', async (_who, start) => {
      await start();

      const { text } = await stored(withNotes);
      expect(text.percentage).toBeCloseTo(shareOf(0), 0);
      expect(text.narrationPercentage).toBeCloseTo(shareOf(0), 0);
    });

    it('is at the end when an app that counts the audio has heard all of it', async () => {
      expect(await narrate(iphone, LAST, { percentage: 99.9, seconds: 999 })).toBe('saved');

      const { text } = await stored(withNotes);
      expect(text.percentage).toBeCloseTo(99.9, 1);
      expect(text.narrationPercentage).toBeCloseTo(99.9, 1);
    });

    it.each([
      [80, 80],
      [50, shareOf(LAST - 30)],
    ])('judges listening and pages against a text at %i without a location by its number', async (percentage, expected) => {
      const stamp = new Date('2026-12-23T16:14:27.000Z');
      await ctx.db.insert(schema.readingProgress).values({
        userId,
        bookFileId: withNotes.bookFileId,
        percentage,
        textWrittenBy: 'session:0',
        updatedAt: stamp,
        textUpdatedAt: stamp,
      });
      const heard = 670_500 + 6 * 8906;

      await listenTo(iphone, heard);

      const { text, audio } = await stored(withNotes);
      expect(audio.percentage).toBeCloseTo(72.4, 0);
      expect(text.percentage).toBeCloseTo(expected, 0);
      expect(await read(web, 30)).toBe('superseded');
      expect(await read(web, 95)).toBe('saved');
    });

    it('takes the last sentence from another sign-in once the audio is as good as over', async () => {
      await listenTo(iphone, 999_000);
      expect((await stored(withNotes)).text.percentage).toBeCloseTo(99.9, 1);

      expect(await narrate(web, 30)).toBe('superseded');
      expect(await narrate(web, LAST)).toBe('saved');
      expect((await stored(withNotes)).text.narrationPercentage).toBeCloseTo(shareOf(LAST), 0);
    });

    it('takes the last page from another sign-in, and the notes after it', async () => {
      await listenTo(iphone, 999_000);

      expect(await read(web, 50)).toBe('superseded');
      expect(await read(web, LAST - 1, 20)).toBe('saved');
      expect(await read(web, SENTENCES + 5)).toBe('saved');
      expect((await stored(withNotes)).text.percentage).toBeCloseTo(shareOf(SENTENCES + 5), 1);
    });

    it('stays finished at the exact end when another sign-in sends an old place', async () => {
      await listenTo(iphone, 1_000_000);
      const { text, audio } = await stored(withNotes);
      expect([text.percentage, text.narrationPercentage, audio.percentage]).toEqual([100, 100, 100]);

      expect(await narrate(web, 50)).toBe('superseded');
      expect(await read(web, 50)).toBe('superseded');
      expect((await stored(withNotes)).text.percentage).toBe(100);
    });

    it.each([999_000, 1_000_000])('lets another sign-in start the book again after it was heard to %i ms', async (end) => {
      await listenTo(iphone, end);

      expect(await narrate(web, 0)).toBe('saved');
      expect((await stored(withNotes)).text.narrationPercentage).toBeCloseTo(shareOf(0), 0);
      expect(await read(web, -FOREWORD)).toBe('saved');
      expect((await stored(withNotes)).text.percentage).toBeLessThan(1);
    });

    it('takes the text along when another sign-in listens to a finished book from the start', async () => {
      await listenTo(iphone, 1_000_000);

      await listenTo(web, 0);

      const { text, audio } = await stored(withNotes);
      expect(audio.percentage).toBe(0);
      expect(text.percentage).toBeCloseTo(shareOf(0), 0);
      expect(text.narrationPercentage).toBe(text.percentage);
    });
  });

  describe('a Kobo that sends a percentage without an exact place, the read-along at 63', () => {
    interface Kobo {
      id: number;
      token: string;
    }
    interface Bookmark {
      LastModified: string;
      ProgressPercent: number;
      Location?: { Source: string; Type: string; Value: string };
    }
    let entitlementId = '';
    let kobo!: Kobo;
    let otherKobo!: Kobo;
    let unsureKobo!: Kobo;

    const asReader = async (method: 'POST' | 'PATCH', url: string, payload: Record<string, unknown>) => {
      const response = await ctx.app.inject({ method, url: `/api/v1/${url}`, headers: authHeader(web), payload });
      expect(response.statusCode, response.body).toBeLessThan(300);
      return response;
    };
    const fromKobo = async (device: Kobo, method: 'GET' | 'PUT', path: string, payload?: Record<string, unknown>) => {
      const response = await ctx.app.inject({ method, url: `/api/v1/kobo/${device.token}/v1/${path}`, ...(payload ? { payload } : {}) });
      expect(response.statusCode, path).toBe(200);
      return response;
    };
    const register = async (name: string) => (await asReader('POST', 'kobo/devices', { name })).json<Kobo>();

    async function download(device: Kobo) {
      await fromKobo(device, 'GET', `books/${entitlementId}/download`);
      await vi.waitFor(async () => {
        const delivery = await ctx.app.get(KoboDeliveryService).current(userId, device.id, epub.bookId);
        expect(delivery?.state).toBe('transfer_observed');
      }, 5000);
    }

    const push = (device: Kobo, percentage: number) => pushBookmark(device, { LastModified: new Date().toISOString(), ProgressPercent: percentage });

    async function pushBookmark(device: Kobo, bookmark: Bookmark): Promise<Bookmark> {
      const readAt = bookmark.LastModified;
      await fromKobo(device, 'PUT', `library/${entitlementId}/state`, {
        ReadingStates: [
          { EntitlementId: entitlementId, LastModified: readAt, CurrentBookmark: bookmark, StatusInfo: { LastModified: readAt, Status: 'Reading' } },
        ],
      });
      return bookmark;
    }

    const pull = async (device: Kobo) =>
      (await fromKobo(device, 'GET', `library/${entitlementId}/state`)).json<{ CurrentBookmark: Bookmark }[]>()[0]!.CurrentBookmark;

    /** Where the location sent to a Kobo stands in the text. */
    async function shareAt(device: Kobo, { Location }: Bookmark) {
      expect(Location).toMatchObject({ Type: 'KoboSpan' });
      const place = await ctx.app
        .get(KoboProgressBridgeService)
        .koboBookmarkToCanonical(userId, epub.bookId, Location!.Source, Location!.Value, device.id);
      expect(place).not.toBeNull();
      return (await ctx.app.get(PositionConverterService).cfiToPercentage({ bookFileId: epub.bookFileId, cfi: place!.cfi }))!;
    }

    beforeAll(async () => {
      await asReader('PATCH', 'kobo/settings', { twoWayProgressSync: true });
      const collection = await asReader('POST', 'collections', { name: `Kobo ${randomUUID().slice(0, 8)}`, icon: 'book', syncToKobo: true });
      await asReader('POST', `collections/${collection.json<{ id: number }>().id}/books`, { bookIds: [epub.bookId] });
      kobo = await register('Kobo');
      otherKobo = await register('Other Kobo');
      unsureKobo = await register('Kobo with an unknown copy');
      await fromKobo(kobo, 'GET', 'library/sync');
      const [entitlement] = await ctx.db
        .select({ id: schema.koboBookEntitlements.entitlementId })
        .from(schema.koboBookEntitlements)
        .where(and(eq(schema.koboBookEntitlements.userId, userId), eq(schema.koboBookEntitlements.bookId, epub.bookId)));
      entitlementId = entitlement!.id;
      await download(kobo);
      await download(otherKobo);
    }, 120_000);

    beforeEach(async () => {
      await ctx.db.delete(schema.koboKnownPositions).where(eq(schema.koboKnownPositions.userId, userId));
      await ctx.db.delete(schema.koboDeviceReadingStates).where(eq(schema.koboDeviceReadingStates.userId, userId));
      await ctx.db.delete(schema.koboReadingStates).where(eq(schema.koboReadingStates.userId, userId));
      expect(await putNarration(web, 63)).toBe('saved');
      expect((await stored()).text.percentage).toBeCloseTo(63, 0);
    });

    it.each([
      ['ahead of', 80],
      ['behind', 40],
    ])('takes a place %s the read-along, keeps the narration, and sends every Kobo that place', async (_side, percentage) => {
      const pushed = await push(kobo, percentage);

      const { text, audio } = await stored();
      expect(text).toMatchObject({ percentage, cfi: null, textWrittenBy: null, mediaOverlayFragment: 'OPS/ch1.xhtml#s63' });
      expect(text.narrationPercentage).toBeCloseTo(63, 0);
      expect(audio.percentage).toBeCloseTo(67.05, 0);

      expect(await pull(kobo)).toEqual(pushed);
      const sent = await pull(otherKobo);
      expect(sent.ProgressPercent).toBe(percentage);
      expect(Math.abs((await shareAt(otherKobo, sent)) - percentage)).toBeLessThan(1.1);

      // Opened and closed there without reading: the near place comes back restamped, and is no reading.
      await pushBookmark(otherKobo, { ...sent, LastModified: new Date().toISOString() });
      const after = await stored();
      expect(after.text).toMatchObject({ percentage, cfi: null, mediaOverlayFragment: 'OPS/ch1.xhtml#s63' });
      expect(after.audio.percentage).toBeCloseTo(67.05, 0);
      expect(await pull(kobo)).toEqual(pushed);
    });

    it('keeps a place ahead while the read-along goes on behind it', async () => {
      const pushed = await push(kobo, 80);

      expect(await putNarration(web, 64)).toBe('saved');
      expect(await putNarration(iphone, 65)).toBe('saved');

      const { text } = await stored();
      expect(text).toMatchObject({ percentage: 80, cfi: null });
      expect(text.narrationPercentage).toBeCloseTo(65, 0);
      expect(await pull(kobo)).toEqual(pushed);
    });

    it('is sent to the sentence once the read-along goes on ahead of its place', async () => {
      await push(kobo, 40);

      expect(await putNarration(web, 64)).toBe('saved');

      const { text } = await stored();
      expect(text.percentage).toBeCloseTo(64, 0);
      const sent = await pull(kobo);
      expect(sent.ProgressPercent).toBeCloseTo(text.percentage, 3);
      expect(Math.abs((await shareAt(kobo, sent)) - 64)).toBeLessThan(1.1);
    });

    it('may move the book forward but not back when nobody knows which copy it holds', async () => {
      await push(unsureKobo, 40);
      expect((await stored()).text.percentage).toBeCloseTo(63, 0);
      expect((await pull(unsureKobo)).ProgressPercent).toBeCloseTo(63, 0);

      const pushed = await push(unsureKobo, 80);
      expect((await stored()).text).toMatchObject({ percentage: 80, cfi: null });
      expect(await pull(unsureKobo)).toEqual(pushed);
    });
  });
});
