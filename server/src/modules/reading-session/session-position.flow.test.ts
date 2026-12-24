import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { ZipArchive } from 'archiver';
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
import { SessionPositionService } from './session-position.service';

const BOOK = 6672;
const AUDIO_FILE = 24520;
const EPUB_FILE = 24522;
const AUDIO_SECONDS = 1000;
const SENTENCES = 100;
// The reader speaks the first 63 sentences slower than the rest, so a place in the text sits
// further along in the audio: the 64th sentence starts 63 percent into the one, 67.05 into the other.
const SLOW_SENTENCES = 63;
const SLOW_SECONDS = 670.5;

const WEB_SESSION = { id: 1289, bookFileId: EPUB_FILE, format: 'epub', endProgress: 63.46, endedAt: new Date('2026-12-22T21:00:00.000Z') };
const PHONE_SESSION = { id: 1290, bookFileId: AUDIO_FILE, format: 'm4b', endProgress: 30, endedAt: new Date('2026-12-23T21:00:00.000Z') };
const WEB_USER = { id: 7, isSuperuser: false, permissions: [], sessionId: 4 } as never;
const PHONE_WRITER = { writtenBy: 'session:9', seenAt: null };

function sentenceStart(index: number): number {
  const slow = Math.min(index, SLOW_SENTENCES) * (SLOW_SECONDS / SLOW_SENTENCES);
  const fast = Math.max(0, index - SLOW_SENTENCES) * ((AUDIO_SECONDS - SLOW_SECONDS) / (SENTENCES - SLOW_SENTENCES));
  return slow + fast;
}

function epubEntries(): Record<string, string> {
  const indexes = Array.from({ length: SENTENCES }, (_, index) => index);
  const spans = indexes.map((index) => `<span id="s${index}">Sentence number ${String(index).padStart(2, '0')} ends.</span>`).join(' ');
  const pars = indexes
    .map(
      (index) =>
        `<par id="p${index}"><text src="ch1.xhtml#s${index}"/><audio src="audio.mp3" clipBegin="${sentenceStart(index).toFixed(3)}s" clipEnd="${sentenceStart(index + 1).toFixed(3)}s"/></par>`,
    )
    .join('');
  return {
    'META-INF/container.xml': `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    'OPS/content.opf': `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>T</dc:title><dc:language>fr</dc:language><dc:identifier id="uid">x</dc:identifier></metadata><manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml" media-overlay="smil1"/><item id="smil1" href="ch1.smil" media-type="application/smil+xml"/><item id="audio" href="audio.mp3" media-type="audio/mpeg"/></manifest><spine><itemref idref="ch1"/></spine></package>`,
    'OPS/ch1.xhtml': `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>1</title></head><body><p>${spans}</p></body></html>`,
    'OPS/ch1.smil': `<?xml version="1.0"?><smil xmlns="http://www.w3.org/ns/SMIL" version="3.0"><body><seq id="seq1">${pars}</seq></body></smil>`,
    'OPS/audio.mp3': 'audio',
  };
}

async function writeEpub(path: string): Promise<void> {
  const archive = new ZipArchive({ zlib: { level: 0 } });
  const chunks: Buffer[] = [];
  archive.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>((resolve, reject) => {
    archive.on('end', resolve);
    archive.on('error', reject);
  });
  archive.append('application/epub+zip', { name: 'mimetype' });
  for (const [name, content] of Object.entries(epubEntries())) archive.append(content, { name });
  await archive.finalize();
  await done;
  await writeFile(path, Buffer.concat(chunks));
}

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
    await writeEpub(epubPath);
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
