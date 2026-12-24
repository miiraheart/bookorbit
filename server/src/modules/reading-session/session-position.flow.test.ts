import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  backMoveTolerance,
  isStaleBackMove,
  storedAudioPosition,
  storedNarrationPosition,
  storedTextPosition,
} from '../../common/utils/progress-guard.utils';
import { audiobookProgress, readingProgress } from '../../db/schema';
import { AudiobookEbookProgressSyncService } from '../book/audiobook-ebook-progress-sync.service';
import { BookRepository } from '../book/book.repository';
import { ChosenPositionService } from '../book/chosen-position.service';
import { EpubDomService } from '../position-converter/epub-dom.service';
import { PositionConverterService } from '../position-converter/position-converter.service';
import { AUDIO_SECONDS, SLOW_SECONDS, writeReadAlongEpub } from './read-along-book.fixtures';
import { SessionPositionService } from './session-position.service';

const BOOK = 6672;
const AUDIO_FILE = 24520;
const EPUB_FILE = 24522;

const WEB_SESSION = { id: 1289, bookFileId: EPUB_FILE, format: 'epub', endProgress: 63.46, endedAt: new Date('2026-12-22T21:00:00.000Z') };
const PHONE_SESSION = { id: 1290, bookFileId: AUDIO_FILE, format: 'm4b', endProgress: 30, endedAt: new Date('2026-12-23T21:00:00.000Z') };
const WEB_USER = { id: 7, isSuperuser: false, permissions: [], sessionId: 4 } as never;
const PHONE_WRITER = { writtenBy: 'session:9', seenAt: null };

type Row = Record<string, unknown>;

describe('a phone session that threw the book back to 30 percent', () => {
  let dir: string;
  let epubPath: string;
  let text: Row;
  let audio: Row;
  let sessions: Array<typeof WEB_SESSION>;
  let service: SessionPositionService;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'bookorbit-session-'));
    epubPath = join(dir, 'read-along.epub');
    await writeReadAlongEpub(epubPath);
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  beforeEach(() => {
    const phoneStamp = new Date('2026-12-23T21:00:00.000Z');
    text = {
      bookFileId: EPUB_FILE,
      percentage: 29.97,
      cfi: null,
      narrationPercentage: 29.97,
      textWrittenBy: 'session:9',
      narrationWrittenBy: 'session:9',
      updatedAt: phoneStamp,
      textUpdatedAt: phoneStamp,
      narrationUpdatedAt: phoneStamp,
    };
    audio = { currentFileId: AUDIO_FILE, positionSeconds: 297.5, percentage: 29.75, revision: 8, writtenBy: 'session:9', updatedAt: phoneStamp };
    sessions = [PHONE_SESSION, WEB_SESSION];

    const tx = {
      insert: (table: unknown) => ({
        values: () => ({
          onConflictDoUpdate: ({ set }: { set: Row }) => {
            if (table === readingProgress) text = { ...text, ...set };
            if (table === audiobookProgress) audio = { ...audio, ...set, revision: (audio.revision as number) + 1 };
            return { returning: () => Promise.resolve([{}]) };
          },
        }),
      }),
      delete: () => ({ where: () => Promise.resolve() }),
    };
    const files = [
      {
        id: AUDIO_FILE,
        absolutePath: '/nowhere/book.m4b',
        format: 'm4b',
        sortOrder: 0,
        durationSeconds: AUDIO_SECONDS,
        mediaOverlayAvailable: false,
      },
      { id: EPUB_FILE, absolutePath: epubPath, format: 'epub', sortOrder: 1, durationSeconds: null, mediaOverlayAvailable: true },
    ];
    const bookRepo = Object.assign(new BookRepository({ transaction: (run: (own: typeof tx) => Promise<void>) => run(tx) } as never), {
      findAudioEbookProgressSyncFiles: () => Promise.resolve({ primaryFileId: EPUB_FILE, files }),
      findReadAloudSyncMode: () => Promise.resolve('auto'),
      findProgress: () => Promise.resolve(text),
      findAudioProgress: () => Promise.resolve(audio),
      findLibraryIdByBookId: () => Promise.resolve(3),
    });
    const fileDb = {
      select: () => ({ from: () => ({ where: () => ({ limit: () => Promise.resolve([{ absolutePath: epubPath, format: 'epub' }]) }) }) }),
    };
    const progressSync = new AudiobookEbookProgressSyncService(bookRepo, new PositionConverterService(new EpubDomService(fileDb as never)));
    const bookService = {
      verifyBookAccess: vi.fn().mockResolvedValue(undefined),
      autoUpdateReadStatusForProgress: vi.fn().mockResolvedValue(undefined),
      syncKoboReadingStateForExternalProgress: vi.fn().mockResolvedValue(undefined),
    };
    const sessionRepo = {
      findSessionPosition: (_user: number, _book: number, id: number) => Promise.resolve(sessions.find((session) => session.id === id) ?? null),
      findLatestSessionPositions: () => Promise.resolve(sessions),
    };
    const sessionService = {
      deleteSessionByBook: async (_book: number, id: number, _user: unknown, within?: (own: typeof tx) => Promise<void>) => {
        await within?.(tx);
        sessions = sessions.filter((session) => session.id !== id);
      },
    };
    const chosen = new ChosenPositionService(bookRepo, bookService as never, progressSync);
    service = new SessionPositionService(sessionRepo as never, bookService as never, chosen, sessionService as never);
  });

  function expectBackAtWebSession() {
    expect(text.percentage).toBe(63.46);
    expect(text.cfi).toEqual(expect.stringMatching(/^epubcfi\(/));
    expect(text.mediaOverlayFragment).toBe('OPS/ch1.xhtml#s63');
    expect(audio.percentage).toBeCloseTo(67.05, 1);
    expect(audio.positionSeconds).toBeCloseTo(SLOW_SECONDS, 0);
    expect(audio.currentFileId).toBe(AUDIO_FILE);
  }

  it('goes back to 63.46 percent of the text and 67.05 of the audio when that session is deleted', async () => {
    const preview = await service.previewDeletion(BOOK, PHONE_SESSION.id, WEB_USER);
    expect(preview).toEqual({ holdsPosition: true, previous: { sessionId: 1289, endProgress: 63.46, endedAt: '2026-12-22T21:00:00.000Z' } });

    const restored = await service.deleteAndRestore(BOOK, PHONE_SESSION.id, WEB_USER);

    expect(restored).toEqual({ fileId: EPUB_FILE, format: 'epub', percentage: 63.46, moved: ['text', 'narration', 'audio'], left: [] });
    expectBackAtWebSession();
    expect(sessions.map((session) => session.id)).toEqual([1289]);
  });

  it('goes to the same place from the continue button, with the phone session still in the log', async () => {
    await service.continueFrom(BOOK, WEB_SESSION.id, WEB_USER);

    expectBackAtWebSession();
    expect(sessions).toHaveLength(2);
    await expect(service.previewDeletion(BOOK, PHONE_SESSION.id, WEB_USER)).resolves.toEqual({ holdsPosition: false, previous: null });
  });

  it('leaves the narration on the scale of the text, so the next save of any player lands', async () => {
    await service.continueFrom(BOOK, WEB_SESSION.id, WEB_USER);

    expect(text.narrationPercentage).toBe(63.46);
    const next = { percentage: 63.45, tolerance: backMoveTolerance(AUDIO_SECONDS) };
    expect(isStaleBackMove(storedNarrationPosition(text as never), next, PHONE_WRITER)).toBe(false);
  });

  it('puts the text where the audio is, not at the percentage of the audio', async () => {
    await service.continueFrom(BOOK, PHONE_SESSION.id, WEB_USER);

    // 300 seconds in, the slow reader is on the 29th of 100 sentences.
    expect(text.mediaOverlayFragment).toBe('OPS/ch1.xhtml#s28');
    expect(text.percentage).toBeCloseTo(28, 0);
    expect(text.narrationPercentage).toBe(text.percentage);
    expect(audio.percentage).toBe(30);
  });

  it('is not thrown back again by the phone sending its old place', async () => {
    const oldRevision = audio.revision;
    await service.continueFrom(BOOK, WEB_SESSION.id, WEB_USER);

    const old = { percentage: 29.97, tolerance: backMoveTolerance(null) };
    expect(isStaleBackMove(storedTextPosition(text as never), old, PHONE_WRITER)).toBe(true);
    expect(isStaleBackMove(storedNarrationPosition(text as never), old, PHONE_WRITER)).toBe(true);
    expect(isStaleBackMove(storedAudioPosition(audio as never), { ...old, tolerance: backMoveTolerance(AUDIO_SECONDS) }, PHONE_WRITER)).toBe(true);
    expect(audio.revision).not.toBe(oldRevision);
  });

  // Released phone apps do not say what they had seen, so their reading on cannot be told from an
  // old place further ahead. Refusing it would refuse real reading.
  it('still lets a phone move the text forward from the chosen place', async () => {
    await service.continueFrom(BOOK, PHONE_SESSION.id, WEB_USER);

    expect(isStaleBackMove(storedTextPosition(text as never), { percentage: 63.46, tolerance: backMoveTolerance(null) }, PHONE_WRITER)).toBe(false);
  });
});
