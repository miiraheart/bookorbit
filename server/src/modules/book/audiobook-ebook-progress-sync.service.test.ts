import { stat } from 'node:fs/promises';

import { buildEpubMediaOverlayPlaylistFromFile } from '../reader/epub/epub-media-overlay';
import { AudiobookEbookProgressSyncService } from './audiobook-ebook-progress-sync.service';

vi.mock('node:fs/promises', () => ({ stat: vi.fn() }));
vi.mock('../reader/epub/epub-media-overlay', () => ({ buildEpubMediaOverlayPlaylistFromFile: vi.fn() }));

const mockStat = vi.mocked(stat);
const mockBuildPlaylist = vi.mocked(buildEpubMediaOverlayPlaylistFromFile);

const SOURCE_TIME = new Date('2026-09-19T12:00:00.000Z');

function makeFiles(audioDuration: number | null = 100) {
  return {
    primaryFileId: 20,
    files: [
      {
        id: 10,
        absolutePath: '/library/audio.mp3',
        format: 'mp3',
        role: 'content',
        sortOrder: 0,
        durationSeconds: audioDuration,
        mediaOverlayAvailable: false,
        mediaOverlayDurationSeconds: null,
      },
      {
        id: 20,
        absolutePath: '/library/standard.epub',
        format: 'epub',
        role: 'content',
        sortOrder: 1,
        durationSeconds: null,
        mediaOverlayAvailable: false,
        mediaOverlayDurationSeconds: null,
      },
      {
        id: 30,
        absolutePath: '/library/read-along.epub',
        format: 'epub',
        role: 'content',
        sortOrder: 2,
        durationSeconds: null,
        mediaOverlayAvailable: true,
        mediaOverlayDurationSeconds: 100,
      },
    ],
  };
}

function makePlaylist() {
  return {
    bookId: 5,
    fileId: 30,
    durationSeconds: 100,
    sections: [],
    resources: [],
    items: [
      {
        index: 0,
        sectionIndex: 0,
        smilHref: 'OPS/chapter.smil',
        textHref: 'OPS/chapter.xhtml',
        textFragment: 'first',
        audioHref: 'OPS/audio.mp3',
        audioMimeType: 'audio/mpeg',
        clipBeginSeconds: 0,
        clipEndSeconds: 50,
        durationSeconds: 50,
        label: null,
      },
      {
        index: 1,
        sectionIndex: 0,
        smilHref: 'OPS/chapter.smil',
        textHref: 'OPS/chapter.xhtml',
        textFragment: 'second',
        audioHref: 'OPS/audio.mp3',
        audioMimeType: 'audio/mpeg',
        clipBeginSeconds: 50,
        clipEndSeconds: 100,
        durationSeconds: 50,
        label: null,
      },
    ],
  };
}

function makePlaylistWithZeroLengthClip() {
  const playlist = makePlaylist();
  return {
    ...playlist,
    items: [
      { ...playlist.items[0]!, textFragment: 'before', clipEndSeconds: 40, durationSeconds: 40 },
      {
        ...playlist.items[1]!,
        textFragment: 'zero',
        clipBeginSeconds: 40,
        clipEndSeconds: 40,
        durationSeconds: 0,
      },
      {
        ...playlist.items[1]!,
        index: 2,
        textFragment: 'after',
        clipBeginSeconds: 40,
        clipEndSeconds: 100,
        durationSeconds: 60,
      },
    ],
  };
}

/** A narration that clips three sentences out of a 1000 second track, leaving long stretches of music and silence between them. */
function makeGappedPlaylist() {
  const playlist = makePlaylist();
  const clip = (index: number, fragment: string, begin: number, end: number) => ({
    ...playlist.items[0]!,
    index,
    textFragment: fragment,
    clipBeginSeconds: begin,
    clipEndSeconds: end,
    durationSeconds: end - begin,
  });
  return { ...playlist, durationSeconds: 300, items: [clip(0, 'a', 0, 100), clip(1, 'b', 500, 600), clip(2, 'c', 900, 1000)] };
}

/** A Storyteller read-along EPUB beside the original, with the audiobook never imported. */
function makeFilesWithoutAudio() {
  const files = makeFiles();
  return { ...files, primaryFileId: 30, files: files.files.filter((file) => file.format === 'epub') };
}

const NO_WRITER_NO_ROW = { writtenBy: null, expectedRevision: null };

function makeFixture(audioDuration = 100, syncFiles: ReturnType<typeof makeFiles> = makeFiles(audioDuration)) {
  const bookRepo = {
    findReadAloudSyncMode: vi.fn().mockResolvedValue('auto'),
    findAudioEbookProgressSyncFiles: vi.fn().mockResolvedValue(syncFiles),
    upsertSyncedEpubProgressIfNewer: vi.fn().mockResolvedValue(true),
    syncKoboReadingStateFromProgress: vi.fn().mockResolvedValue(undefined),
    upsertAudioProgress: vi.fn().mockResolvedValue({ revision: 2 }),
    findProgress: vi.fn().mockResolvedValue(null),
    findAudioProgress: vi.fn().mockResolvedValue(null),
  };
  const positionConverter = {
    fragmentToPositions: vi.fn(({ bookFileId, fragment }: { bookFileId: number; fragment: string }) =>
      Promise.resolve({ status: 'exact', cfi: `epubcfi(${bookFileId}-${fragment})`, koreaderProgress: `/body/${bookFileId}/${fragment}` }),
    ),
    nearestFragmentForPosition: vi.fn().mockResolvedValue({ status: 'exact', fragment: 'second', chapterIndex: 0 }),
    cfiToPercentage: vi.fn().mockResolvedValue(null),
  };
  return {
    bookRepo,
    positionConverter,
    service: new AudiobookEbookProgressSyncService(bookRepo as never, positionConverter as never),
  };
}

describe('AudiobookEbookProgressSyncService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStat.mockResolvedValue({ mtimeMs: 1234 } as never);
    mockBuildPlaylist.mockResolvedValue(makePlaylist());
  });

  it('maps accepted audiobook progress to both the normal and read-along EPUB', async () => {
    const { service, bookRepo, positionConverter } = makeFixture();

    await expect(
      service.syncFromAudioProgress({
        userId: 7,
        bookId: 5,
        currentFileId: 10,
        positionSeconds: 75,
        percentage: 75,
        syncKobo: true,
        sourceUpdatedAt: SOURCE_TIME,
      }),
    ).resolves.toBe(true);

    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledTimes(2);
    // The plain EPUB has no narration to resume, so it gets the text position without a marker.
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        userId: 7,
        fileId: 20,
        percentage: 75,
        positionSeconds: null,
        mediaOverlayFragment: null,
        mediaOverlaySectionIndex: null,
        sourceUpdatedAt: SOURCE_TIME,
      }),
    );
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        userId: 7,
        fileId: 30,
        percentage: 75,
        positionSeconds: 75,
        mediaOverlayFragment: 'OPS/chapter.xhtml#second',
        mediaOverlaySectionIndex: 0,
        sourceUpdatedAt: SOURCE_TIME,
      }),
    );
    expect(bookRepo.syncKoboReadingStateFromProgress).toHaveBeenCalledWith(7, 20, 75, null, null, null, null);
    expect(positionConverter.fragmentToPositions).toHaveBeenCalledWith(
      expect.objectContaining({ bookFileId: 20, sourceBookFileId: 30, fragment: 'second' }),
    );
  });

  it.each([40, 75, 100])('skips a zero-length media-overlay clip when mapping %s seconds', async (positionSeconds) => {
    const { service, bookRepo, positionConverter } = makeFixture();
    mockBuildPlaylist.mockResolvedValueOnce(makePlaylistWithZeroLengthClip());

    await expect(
      service.syncFromAudioProgress({
        userId: 7,
        bookId: 5,
        currentFileId: 10,
        positionSeconds,
        percentage: positionSeconds,
        syncKobo: false,
        sourceUpdatedAt: SOURCE_TIME,
      }),
    ).resolves.toBe(true);

    expect(positionConverter.fragmentToPositions).toHaveBeenCalledTimes(2);
    expect(positionConverter.fragmentToPositions).toHaveBeenNthCalledWith(1, expect.objectContaining({ fragment: 'after' }));
    expect(positionConverter.fragmentToPositions).toHaveBeenNthCalledWith(2, expect.objectContaining({ fragment: 'after' }));
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledTimes(2);
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        fileId: 20,
        cfi: 'epubcfi(20-after)',
        percentage: positionSeconds,
        positionSeconds: null,
        mediaOverlayFragment: null,
      }),
    );
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        fileId: 30,
        percentage: positionSeconds,
        positionSeconds,
        mediaOverlayFragment: 'OPS/chapter.xhtml#after',
      }),
    );
  });

  it('does not replace or forward a newer EPUB position', async () => {
    const { service, bookRepo } = makeFixture();
    bookRepo.upsertSyncedEpubProgressIfNewer.mockResolvedValue(false);

    await expect(
      service.syncFromAudioProgress({
        userId: 7,
        bookId: 5,
        currentFileId: 10,
        positionSeconds: 25,
        percentage: 25,
        syncKobo: true,
        sourceUpdatedAt: SOURCE_TIME,
      }),
    ).resolves.toBe(false);

    expect(bookRepo.syncKoboReadingStateFromProgress).not.toHaveBeenCalled();
  });

  it('maps an EPUB position to revision-safe audiobook progress and the sibling EPUB', async () => {
    const { service, bookRepo, positionConverter } = makeFixture();

    await expect(
      service.syncFromEbookProgress({
        userId: 7,
        bookId: 5,
        bookFileId: 20,
        percentage: 75,
        cfi: 'epubcfi(/6/4)',
        sourceUpdatedAt: SOURCE_TIME,
      }),
    ).resolves.toBe(true);

    expect(bookRepo.upsertAudioProgress).toHaveBeenCalledWith(7, 5, 10, 50, 50, SOURCE_TIME, NO_WRITER_NO_ROW);
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledWith(
      expect.objectContaining({ fileId: 30, percentage: 75, positionSeconds: 50, sourceUpdatedAt: SOURCE_TIME }),
    );
    expect(positionConverter.nearestFragmentForPosition).toHaveBeenCalledWith(expect.objectContaining({ bookFileId: 20, sourceBookFileId: 30 }));
  });

  describe('copies a stale device cannot make', () => {
    const IPAD_AT = new Date('2026-12-20T21:47:00.000Z');
    const iphone = { writtenBy: 'session:12', seenAt: null };

    // Two minutes of a 100 second recording is all of it, so this book is long enough to go back in.
    const makeLongPlaylist = () => {
      const playlist = makePlaylist();
      const scale = (item: (typeof playlist.items)[number]) => ({
        ...item,
        clipBeginSeconds: item.clipBeginSeconds * 100,
        clipEndSeconds: item.clipEndSeconds * 100,
        durationSeconds: item.durationSeconds * 100,
      });
      return { ...playlist, durationSeconds: 10_000, items: playlist.items.map(scale) };
    };

    it('does not drag an audiobook another device took to 99% back to an earlier EPUB position', async () => {
      mockBuildPlaylist.mockResolvedValue(makeLongPlaylist());
      const { service, bookRepo } = makeFixture(10_000);
      bookRepo.findAudioProgress.mockResolvedValue({ percentage: 99, revision: 1334, writtenBy: 'session:11', updatedAt: IPAD_AT });

      await expect(
        service.syncFromEbookProgress({
          userId: 7,
          bookId: 5,
          bookFileId: 20,
          percentage: 75,
          cfi: 'epubcfi(/6/4)',
          sourceUpdatedAt: SOURCE_TIME,
          writer: iphone,
        }),
      ).resolves.toBe(false);

      expect(bookRepo.upsertAudioProgress).not.toHaveBeenCalled();
      expect(bookRepo.upsertSyncedEpubProgressIfNewer).not.toHaveBeenCalled();

      bookRepo.findAudioProgress.mockResolvedValue({ percentage: 99, revision: 1334, writtenBy: 'session:12', updatedAt: IPAD_AT });
      await service.syncFromEbookProgress({
        userId: 7,
        bookId: 5,
        bookFileId: 20,
        percentage: 75,
        cfi: 'epubcfi(/6/4)',
        sourceUpdatedAt: SOURCE_TIME,
        writer: iphone,
      });
      expect(bookRepo.upsertAudioProgress).toHaveBeenCalledOnce();
    });

    it('carries the move back of the device that took the audiobook to 63%, on the row it was judged on', async () => {
      const { service, bookRepo } = makeFixture();
      bookRepo.findAudioProgress.mockResolvedValue({ percentage: 63, revision: 1334, writtenBy: 'session:12', updatedAt: IPAD_AT });

      await service.syncFromEbookProgress({
        userId: 7,
        bookId: 5,
        bookFileId: 20,
        percentage: 75,
        cfi: 'epubcfi(/6/4)',
        sourceUpdatedAt: SOURCE_TIME,
        writer: iphone,
      });

      expect(bookRepo.upsertAudioProgress).toHaveBeenCalledWith(7, 5, 10, 50, 50, SOURCE_TIME, { writtenBy: 'session:12', expectedRevision: 1334 });
    });

    it('does not drag an EPUB another device read to 63% back to an audiobook position at 50%', async () => {
      const { service, bookRepo } = makeFixture();
      const stored = {
        percentage: 63,
        cfi: null,
        narrationPercentage: 63,
        textWrittenBy: 'session:11',
        narrationWrittenBy: 'session:11',
        updatedAt: IPAD_AT,
        textUpdatedAt: IPAD_AT,
        narrationUpdatedAt: IPAD_AT,
      };
      bookRepo.findProgress.mockResolvedValue(stored);

      await expect(
        service.syncFromAudioProgress({
          userId: 7,
          bookId: 5,
          currentFileId: 10,
          positionSeconds: 50,
          percentage: 50,
          syncKobo: true,
          writer: iphone,
        }),
      ).resolves.toBe(false);

      expect(bookRepo.upsertSyncedEpubProgressIfNewer).not.toHaveBeenCalled();
      expect(bookRepo.syncKoboReadingStateFromProgress).not.toHaveBeenCalled();

      bookRepo.findProgress.mockResolvedValue({ ...stored, textWrittenBy: 'session:12', narrationWrittenBy: 'session:12' });
      await service.syncFromAudioProgress({
        userId: 7,
        bookId: 5,
        currentFileId: 10,
        positionSeconds: 50,
        percentage: 50,
        syncKobo: false,
        writer: iphone,
      });
      expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledWith(
        expect.objectContaining({
          guard: { writtenBy: 'session:12', expected: { updatedAt: IPAD_AT, textUpdatedAt: IPAD_AT, narrationUpdatedAt: IPAD_AT } },
        }),
      );
    });
  });

  it('places audiobook progress on the sentence being spoken when the narration leaves gaps in the audio', async () => {
    mockBuildPlaylist.mockResolvedValue(makeGappedPlaylist());
    const { service, bookRepo } = makeFixture(1000);

    await expect(
      service.syncFromAudioProgress({ userId: 7, bookId: 5, currentFileId: 10, positionSeconds: 550, percentage: 55, syncKobo: false }),
    ).resolves.toBe(true);

    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledWith(
      expect.objectContaining({ fileId: 30, positionSeconds: 150, mediaOverlayFragment: 'OPS/chapter.xhtml#b', percentage: 50 }),
    );
  });

  it('moves to the sentence about to be spoken while the audiobook plays through a gap', async () => {
    mockBuildPlaylist.mockResolvedValue(makeGappedPlaylist());
    const { service, bookRepo } = makeFixture(1000);

    await service.syncFromAudioProgress({ userId: 7, bookId: 5, currentFileId: 10, positionSeconds: 800, percentage: 80, syncKobo: false });

    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledWith(
      expect.objectContaining({ fileId: 30, positionSeconds: 200, mediaOverlayFragment: 'OPS/chapter.xhtml#c' }),
    );
  });

  it('maps an EPUB position to the audiobook second its sentence starts at when the narration leaves gaps', async () => {
    mockBuildPlaylist.mockResolvedValue(makeGappedPlaylist());
    const { service, bookRepo, positionConverter } = makeFixture(1000);
    positionConverter.nearestFragmentForPosition.mockResolvedValue({ status: 'exact', fragment: 'b', chapterIndex: 0 });

    await expect(
      service.syncFromEbookProgress({ userId: 7, bookId: 5, bookFileId: 20, percentage: 40, cfi: 'epubcfi(/6/4)', sourceUpdatedAt: SOURCE_TIME }),
    ).resolves.toBe(true);

    expect(bookRepo.upsertAudioProgress).toHaveBeenCalledWith(7, 5, 10, 500, 50, SOURCE_TIME, NO_WRITER_NO_ROW);
  });

  // A phone that counts narration seconds along the audio: 950 s into a track whose spoken clips add up to 300 s.
  it('places a marker by its sentence when its seconds were counted along the audio', async () => {
    mockBuildPlaylist.mockResolvedValue(makeGappedPlaylist());
    const { service, bookRepo } = makeFixture(1000);

    await expect(
      service.syncFromEbookProgress({
        userId: 7,
        bookId: 5,
        bookFileId: 30,
        percentage: 95,
        positionSeconds: 950,
        mediaOverlayFragment: 'OPS/chapter.xhtml#c',
        mediaOverlaySectionIndex: 0,
        sourceUpdatedAt: SOURCE_TIME,
        syncSiblingEpubs: false,
      }),
    ).resolves.toBe(true);

    expect(bookRepo.upsertAudioProgress).toHaveBeenCalledWith(7, 5, 10, 900, 90, SOURCE_TIME, NO_WRITER_NO_ROW);
  });

  it('reports a marker on the narration clock by the sentence it names', async () => {
    mockBuildPlaylist.mockResolvedValue(makeGappedPlaylist());
    const { service } = makeFixture(1000);
    const marker = { bookId: 5, bookFileId: 30, mediaOverlaySectionIndex: 0 };

    await expect(service.narrationClockPosition({ ...marker, positionSeconds: 950, mediaOverlayFragment: 'OPS/chapter.xhtml#c' })).resolves.toEqual({
      seconds: 200,
      totalSeconds: 300,
      textPercentage: null,
    });
    await expect(service.narrationClockPosition({ ...marker, positionSeconds: 510, mediaOverlayFragment: 'OPS/chapter.xhtml#b' })).resolves.toEqual({
      seconds: 100,
      totalSeconds: 300,
      textPercentage: null,
    });
    await expect(service.narrationClockPosition({ ...marker, positionSeconds: 150, mediaOverlayFragment: 'OPS/chapter.xhtml#b' })).resolves.toEqual({
      seconds: 150,
      totalSeconds: 300,
      textPercentage: null,
    });
    await expect(service.narrationClockPosition({ ...marker, bookFileId: 20, positionSeconds: 150 })).resolves.toBeNull();
  });

  it('skips a zero-length clip when propagating an EPUB narration position to a sibling', async () => {
    const { service, bookRepo, positionConverter } = makeFixture();
    mockBuildPlaylist.mockResolvedValueOnce(makePlaylistWithZeroLengthClip());

    await expect(
      service.syncFromEbookProgress({
        userId: 7,
        bookId: 5,
        bookFileId: 30,
        percentage: 75,
        positionSeconds: 75,
        mediaOverlayFragment: 'OPS/chapter.xhtml#after',
        mediaOverlaySectionIndex: 0,
        sourceUpdatedAt: SOURCE_TIME,
      }),
    ).resolves.toBe(true);

    expect(bookRepo.upsertAudioProgress).toHaveBeenCalledWith(7, 5, 10, 75, 75, SOURCE_TIME, NO_WRITER_NO_ROW);
    expect(positionConverter.fragmentToPositions).toHaveBeenCalledWith(
      expect.objectContaining({ bookFileId: 20, sourceBookFileId: 30, fragment: 'after' }),
    );
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledWith(
      expect.objectContaining({ fileId: 20, cfi: 'epubcfi(20-after)', positionSeconds: null, mediaOverlayFragment: null }),
    );
  });

  it('follows the text position of a plain EPUB that sends back a narration marker an older sync left on it', async () => {
    const { service, bookRepo, positionConverter } = makeFixture();

    await expect(
      service.syncFromEbookProgress({
        userId: 7,
        bookId: 5,
        bookFileId: 20,
        percentage: 75,
        cfi: 'epubcfi(/6/4)',
        positionSeconds: 10,
        mediaOverlayFragment: 'OPS/chapter.xhtml#first',
        mediaOverlaySectionIndex: 0,
        sourceUpdatedAt: SOURCE_TIME,
      }),
    ).resolves.toBe(true);

    // The stale marker names 'first' at 10 seconds; the page the reader is on resolves to 'second'.
    expect(positionConverter.nearestFragmentForPosition).toHaveBeenCalledWith(expect.objectContaining({ bookFileId: 20, cfi: 'epubcfi(/6/4)' }));
    expect(bookRepo.upsertAudioProgress).toHaveBeenCalledWith(7, 5, 10, 50, 50, SOURCE_TIME, NO_WRITER_NO_ROW);
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledWith(
      expect.objectContaining({ fileId: 30, positionSeconds: 50, mediaOverlayFragment: 'OPS/chapter.xhtml#second' }),
    );
  });

  it('writes a read-along position to the plain sibling without a narration marker', async () => {
    const { service, bookRepo } = makeFixture();

    await expect(
      service.syncFromEbookProgress({ userId: 7, bookId: 5, bookFileId: 30, percentage: 75, cfi: 'epubcfi(/6/4)', sourceUpdatedAt: SOURCE_TIME }),
    ).resolves.toBe(true);

    expect(bookRepo.upsertAudioProgress).toHaveBeenCalledWith(7, 5, 10, 50, 50, SOURCE_TIME, NO_WRITER_NO_ROW);
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledOnce();
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledWith(
      expect.objectContaining({
        fileId: 20,
        percentage: 75,
        positionSeconds: null,
        mediaOverlayFragment: null,
        mediaOverlaySectionIndex: null,
      }),
    );
  });

  it('stops sibling propagation when a newer audiobook state rejects the source write', async () => {
    const { service, bookRepo } = makeFixture();
    bookRepo.upsertAudioProgress.mockResolvedValue(undefined);

    await expect(
      service.syncFromEbookProgress({
        userId: 7,
        bookId: 5,
        bookFileId: 20,
        percentage: 75,
        cfi: 'epubcfi(/6/4)',
        sourceUpdatedAt: SOURCE_TIME,
      }),
    ).resolves.toBe(false);

    expect(bookRepo.upsertSyncedEpubProgressIfNewer).not.toHaveBeenCalled();
  });

  it('syncs narration to the audiobook without moving a sibling text position', async () => {
    const { service, bookRepo } = makeFixture();

    await expect(
      service.syncFromEbookProgress({
        userId: 7,
        bookId: 5,
        bookFileId: 30,
        percentage: 32,
        positionSeconds: 10,
        mediaOverlayFragment: 'OPS/chapter.xhtml#first',
        mediaOverlaySectionIndex: 0,
        sourceUpdatedAt: SOURCE_TIME,
        syncSiblingEpubs: false,
      }),
    ).resolves.toBe(true);

    expect(bookRepo.upsertAudioProgress).toHaveBeenCalledWith(7, 5, 10, 10, 10, SOURCE_TIME, NO_WRITER_NO_ROW);
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).not.toHaveBeenCalled();
  });

  it('rejects mapping when audiobook and overlay durations exceed tolerance', async () => {
    const { service, bookRepo } = makeFixture(120);

    await expect(
      service.syncFromAudioProgress({
        userId: 7,
        bookId: 5,
        currentFileId: 10,
        positionSeconds: 50,
        percentage: 50,
        syncKobo: false,
      }),
    ).resolves.toBe(false);

    expect(bookRepo.upsertSyncedEpubProgressIfNewer).not.toHaveBeenCalled();
  });

  it('does no mapping work when read-aloud sync is disabled', async () => {
    const { service, bookRepo } = makeFixture();
    bookRepo.findReadAloudSyncMode.mockResolvedValue('disabled');

    await expect(
      service.syncFromAudioProgress({
        userId: 7,
        bookId: 5,
        currentFileId: 10,
        positionSeconds: 50,
        percentage: 50,
        syncKobo: false,
      }),
    ).resolves.toBe(false);

    expect(bookRepo.findAudioEbookProgressSyncFiles).not.toHaveBeenCalled();
    expect(mockBuildPlaylist).not.toHaveBeenCalled();
  });
});

describe('AudiobookEbookProgressSyncService sibling EPUBs without an audiobook', () => {
  const KOREADER_XPOINTER = '/body/DocFragment[1]/body/p[3]/text().0';

  beforeEach(() => {
    vi.clearAllMocks();
    mockStat.mockResolvedValue({ mtimeMs: 1234 } as never);
    mockBuildPlaylist.mockResolvedValue(makePlaylist());
  });

  it('carries a device position on the original EPUB to the read-along copy', async () => {
    const { service, bookRepo, positionConverter } = makeFixture(100, makeFilesWithoutAudio());

    await expect(
      service.syncFromEbookProgress({
        userId: 7,
        bookId: 5,
        bookFileId: 20,
        percentage: 69,
        cfi: 'epubcfi(/6/4)',
        koreaderProgress: KOREADER_XPOINTER,
        sourceUpdatedAt: SOURCE_TIME,
      }),
    ).resolves.toBe(true);

    expect(bookRepo.upsertAudioProgress).not.toHaveBeenCalled();
    expect(positionConverter.nearestFragmentForPosition).toHaveBeenCalledWith(
      expect.objectContaining({ bookFileId: 20, sourceBookFileId: 30, cfi: 'epubcfi(/6/4)', xpointer: KOREADER_XPOINTER }),
    );
    expect(positionConverter.fragmentToPositions).toHaveBeenCalledWith({ bookFileId: 30, sourceBookFileId: 30, chapterIndex: 0, fragment: 'second' });
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledOnce();
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledWith({
      userId: 7,
      fileId: 30,
      cfi: 'epubcfi(30-second)',
      koreaderProgress: '/body/30/second',
      percentage: 69,
      positionSeconds: 50,
      mediaOverlayFragment: 'OPS/chapter.xhtml#second',
      mediaOverlaySectionIndex: 0,
      sourceUpdatedAt: SOURCE_TIME,
      guard: { writtenBy: null, expected: null },
    });
  });

  it('carries a web position on the read-along copy to the original without a narration marker', async () => {
    const { service, bookRepo, positionConverter } = makeFixture(100, makeFilesWithoutAudio());

    await expect(
      service.syncFromEbookProgress({
        userId: 7,
        bookId: 5,
        bookFileId: 30,
        percentage: 67,
        cfi: 'epubcfi(/6/4)',
        koreaderProgress: KOREADER_XPOINTER,
        sourceUpdatedAt: SOURCE_TIME,
      }),
    ).resolves.toBe(true);

    expect(positionConverter.nearestFragmentForPosition).toHaveBeenCalledWith(expect.objectContaining({ bookFileId: 30, sourceBookFileId: 30 }));
    expect(positionConverter.fragmentToPositions).toHaveBeenCalledWith({ bookFileId: 20, sourceBookFileId: 30, chapterIndex: 0, fragment: 'second' });
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledOnce();
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledWith({
      userId: 7,
      fileId: 20,
      cfi: 'epubcfi(20-second)',
      koreaderProgress: '/body/20/second',
      percentage: 67,
      positionSeconds: null,
      mediaOverlayFragment: null,
      mediaOverlaySectionIndex: null,
      sourceUpdatedAt: SOURCE_TIME,
      guard: { writtenBy: null, expected: null },
    });
  });

  it('parses nothing for a read-along EPUB that has no sibling and no audiobook', async () => {
    const readAlongOnly = makeFilesWithoutAudio();
    readAlongOnly.files = readAlongOnly.files.filter((file) => file.id === 30);
    const { service, bookRepo, positionConverter } = makeFixture(100, readAlongOnly);

    await expect(
      service.syncFromEbookProgress({ userId: 7, bookId: 5, bookFileId: 30, percentage: 67, cfi: 'epubcfi(/6/4)', sourceUpdatedAt: SOURCE_TIME }),
    ).resolves.toBe(false);

    expect(mockStat).not.toHaveBeenCalled();
    expect(mockBuildPlaylist).not.toHaveBeenCalled();
    expect(positionConverter.nearestFragmentForPosition).not.toHaveBeenCalled();
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).not.toHaveBeenCalled();
  });

  it('parses nothing for a narration write that did not move the text position', async () => {
    const { service, bookRepo, positionConverter } = makeFixture(100, makeFilesWithoutAudio());

    await expect(
      service.syncFromEbookProgress({
        userId: 7,
        bookId: 5,
        bookFileId: 30,
        percentage: 32,
        positionSeconds: 10,
        mediaOverlayFragment: 'OPS/chapter.xhtml#first',
        mediaOverlaySectionIndex: 0,
        sourceUpdatedAt: SOURCE_TIME,
        syncSiblingEpubs: false,
      }),
    ).resolves.toBe(false);

    expect(mockBuildPlaylist).not.toHaveBeenCalled();
    expect(positionConverter.nearestFragmentForPosition).not.toHaveBeenCalled();
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).not.toHaveBeenCalled();
  });

  it('keeps every copy on its own position when read-aloud sync is disabled', async () => {
    const { service, bookRepo } = makeFixture(100, makeFilesWithoutAudio());
    bookRepo.findReadAloudSyncMode.mockResolvedValue('disabled');

    await expect(
      service.syncFromEbookProgress({ userId: 7, bookId: 5, bookFileId: 20, percentage: 69, koreaderProgress: KOREADER_XPOINTER }),
    ).resolves.toBe(false);

    expect(bookRepo.findAudioEbookProgressSyncFiles).not.toHaveBeenCalled();
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).not.toHaveBeenCalled();
  });

  it.each([
    ['its duration is too far from the narration', () => makeFixture(120)],
    ['a file has no duration', () => makeFixture(100, makeFiles(null))],
  ])('syncs the sibling EPUB by text when the audiobook cannot be mapped because %s', async (_reason, fixture) => {
    const { service, bookRepo } = fixture();

    await expect(
      service.syncFromEbookProgress({
        userId: 7,
        bookId: 5,
        bookFileId: 20,
        percentage: 69,
        koreaderProgress: KOREADER_XPOINTER,
        sourceUpdatedAt: SOURCE_TIME,
      }),
    ).resolves.toBe(true);

    expect(bookRepo.upsertAudioProgress).not.toHaveBeenCalled();
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledOnce();
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledWith(
      expect.objectContaining({ fileId: 30, percentage: 69, positionSeconds: 50, mediaOverlayFragment: 'OPS/chapter.xhtml#second' }),
    );
  });

  it('writes nothing when the copies do not share the chapter text', async () => {
    const { service, bookRepo, positionConverter } = makeFixture(100, makeFilesWithoutAudio());
    positionConverter.fragmentToPositions.mockResolvedValue({ status: 'failed', reason: 'chapter_text_mismatch' } as never);

    await expect(
      service.syncFromEbookProgress({ userId: 7, bookId: 5, bookFileId: 30, percentage: 67, cfi: 'epubcfi(/6/4)', sourceUpdatedAt: SOURCE_TIME }),
    ).resolves.toBe(false);

    expect(bookRepo.upsertSyncedEpubProgressIfNewer).not.toHaveBeenCalled();
  });

  it('writes nothing when the position cannot be placed on the narration', async () => {
    const { service, bookRepo, positionConverter } = makeFixture(100, makeFilesWithoutAudio());
    positionConverter.nearestFragmentForPosition.mockResolvedValue({ status: 'failed', reason: 'no_candidate_fragments' });

    await expect(
      service.syncFromEbookProgress({ userId: 7, bookId: 5, bookFileId: 20, percentage: 69, koreaderProgress: KOREADER_XPOINTER }),
    ).resolves.toBe(false);

    expect(positionConverter.fragmentToPositions).not.toHaveBeenCalled();
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).not.toHaveBeenCalled();
  });

  it('reports no sync when the sibling already holds a newer position', async () => {
    const { service, bookRepo } = makeFixture(100, makeFilesWithoutAudio());
    bookRepo.upsertSyncedEpubProgressIfNewer.mockResolvedValue(false);

    await expect(
      service.syncFromEbookProgress({ userId: 7, bookId: 5, bookFileId: 20, percentage: 69, koreaderProgress: KOREADER_XPOINTER }),
    ).resolves.toBe(false);

    expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledOnce();
  });
});

describe('AudiobookEbookProgressSyncService narration following the text', () => {
  const NARRATED_AT = new Date('2026-09-19T11:00:00.000Z');

  function makeNarrationFixture(progress: Record<string, unknown> | null) {
    const fixture = makeFixture(100, makeFilesWithoutAudio());
    Object.assign(fixture.bookRepo, {
      findProgress: vi.fn().mockResolvedValue(progress),
      advanceNarrationMarker: vi.fn().mockResolvedValue(true),
    });
    return fixture as typeof fixture & {
      bookRepo: typeof fixture.bookRepo & { findProgress: ReturnType<typeof vi.fn>; advanceNarrationMarker: ReturnType<typeof vi.fn> };
    };
  }

  const marker = (fragment: string) => ({
    positionSeconds: null,
    mediaOverlayFragment: `OPS/chapter.xhtml#${fragment}`,
    mediaOverlaySectionIndex: 0,
    narrationUpdatedAt: NARRATED_AT,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockStat.mockResolvedValue({ mtimeMs: 1234 } as never);
    mockBuildPlaylist.mockResolvedValue(makePlaylist());
  });

  const reading = { userId: 7, bookId: 5, bookFileId: 30, percentage: 60, cfi: 'epubcfi(/6/4!/4/90/1:0)', sourceUpdatedAt: SOURCE_TIME };

  // A page reached on a Kobo, a phone or the web is where listening should pick up.
  it('moves the marker to the sentence a newer page reached', async () => {
    const { service, bookRepo, positionConverter } = makeNarrationFixture(marker('first'));

    await expect(service.advanceNarrationToText(reading)).resolves.toBe(true);

    expect(positionConverter.nearestFragmentForPosition).toHaveBeenCalledWith(
      expect.objectContaining({ bookFileId: 30, cfi: reading.cfi, sourceBookFileId: 30 }),
    );
    expect(bookRepo.advanceNarrationMarker).toHaveBeenCalledWith({
      userId: 7,
      fileId: 30,
      mediaOverlayFragment: 'OPS/chapter.xhtml#second',
      mediaOverlaySectionIndex: 0,
      percentage: 60,
      sourceUpdatedAt: SOURCE_TIME,
      narrationWrittenBy: null,
    });
  });

  // A page starts behind the sentence being narrated on it; turning to it must not replay audio.
  it('leaves a marker the page has not passed', async () => {
    const { service, bookRepo } = makeNarrationFixture(marker('second'));

    await expect(service.advanceNarrationToText(reading)).resolves.toBe(false);
    expect(bookRepo.advanceNarrationMarker).not.toHaveBeenCalled();
  });

  it('leaves a marker less than a page ahead of a newer page', async () => {
    const { service, bookRepo, positionConverter } = makeNarrationFixture(marker('second'));
    positionConverter.nearestFragmentForPosition.mockResolvedValueOnce({ status: 'exact', fragment: 'first', chapterIndex: 0 });

    await expect(service.advanceNarrationToText(reading)).resolves.toBe(false);
    expect(bookRepo.advanceNarrationMarker).not.toHaveBeenCalled();
  });

  // Going back pages to read them again takes the narration along.
  it('pulls the marker back to a newer page well behind it', async () => {
    const { service, bookRepo, positionConverter } = makeNarrationFixture(marker('second'));
    const playlist = makePlaylist();
    mockBuildPlaylist.mockResolvedValueOnce({
      ...playlist,
      durationSeconds: 300,
      items: [
        { ...playlist.items[0]!, clipEndSeconds: 150, durationSeconds: 150 },
        { ...playlist.items[1]!, clipBeginSeconds: 150, clipEndSeconds: 300, durationSeconds: 150 },
      ],
    });
    positionConverter.nearestFragmentForPosition.mockResolvedValueOnce({ status: 'exact', fragment: 'first', chapterIndex: 0 });

    await expect(service.advanceNarrationToText(reading)).resolves.toBe(true);
    expect(bookRepo.advanceNarrationMarker).toHaveBeenCalledWith(expect.objectContaining({ mediaOverlayFragment: 'OPS/chapter.xhtml#first' }));
  });

  it('pulls the marker back to a newer page in an earlier chapter', async () => {
    const { service, bookRepo, positionConverter } = makeNarrationFixture({ ...marker('second'), mediaOverlaySectionIndex: 1 });
    const playlist = makePlaylist();
    mockBuildPlaylist.mockResolvedValueOnce({
      ...playlist,
      items: [playlist.items[0]!, { ...playlist.items[1]!, sectionIndex: 1, textHref: 'OPS/chapter.xhtml' }],
    });
    positionConverter.nearestFragmentForPosition.mockResolvedValueOnce({ status: 'exact', fragment: 'first', chapterIndex: 0 });

    await expect(service.advanceNarrationToText(reading)).resolves.toBe(true);
    expect(bookRepo.advanceNarrationMarker).toHaveBeenCalledWith(expect.objectContaining({ mediaOverlaySectionIndex: 0 }));
  });

  it('leaves narration saved after the page', async () => {
    const { service, bookRepo } = makeNarrationFixture({ ...marker('first'), narrationUpdatedAt: new Date('2026-09-19T12:30:00.000Z') });

    await expect(service.advanceNarrationToText(reading)).resolves.toBe(false);
    expect(bookRepo.advanceNarrationMarker).not.toHaveBeenCalled();
  });

  it('starts a file that was never narrated at the sentence the reader reached', async () => {
    const { service, bookRepo } = makeNarrationFixture({
      positionSeconds: null,
      mediaOverlayFragment: null,
      mediaOverlaySectionIndex: null,
      narrationUpdatedAt: null,
    });

    await expect(service.advanceNarrationToText(reading)).resolves.toBe(true);
    expect(bookRepo.advanceNarrationMarker).toHaveBeenCalledWith(expect.objectContaining({ mediaOverlayFragment: 'OPS/chapter.xhtml#second' }));
  });

  it('places a marker saved only as seconds by its sentence', async () => {
    const { service, bookRepo } = makeNarrationFixture({ ...marker('first'), mediaOverlayFragment: null, positionSeconds: 75 });

    await expect(service.advanceNarrationToText(reading)).resolves.toBe(false);
    expect(bookRepo.advanceNarrationMarker).not.toHaveBeenCalled();
  });

  it('does nothing for a file without narration', async () => {
    const { service, bookRepo } = makeNarrationFixture(marker('first'));

    await expect(service.advanceNarrationToText({ ...reading, bookFileId: 20 })).resolves.toBe(false);
    expect(bookRepo.findProgress).not.toHaveBeenCalled();
    expect(bookRepo.advanceNarrationMarker).not.toHaveBeenCalled();
  });

  it('reports a failure without throwing', async () => {
    const { service, bookRepo, positionConverter } = makeNarrationFixture(marker('first'));
    positionConverter.nearestFragmentForPosition.mockRejectedValueOnce(new Error('unreadable chapter'));

    await expect(service.advanceNarrationToText(reading)).resolves.toBe(false);
    expect(bookRepo.advanceNarrationMarker).not.toHaveBeenCalled();
  });

  // The cover has no narration of its own; a reader back on it is before the first sentence.
  it('pulls the marker back to the first narrated sentence for a page on the cover', async () => {
    const { service, bookRepo, positionConverter } = makeNarrationFixture({ ...marker('second'), mediaOverlaySectionIndex: 2 });
    const playlist = makePlaylist();
    mockBuildPlaylist.mockResolvedValueOnce({
      ...playlist,
      items: [
        { ...playlist.items[0]!, sectionIndex: 1 },
        { ...playlist.items[1]!, sectionIndex: 2 },
      ],
    });
    positionConverter.nearestFragmentForPosition.mockResolvedValueOnce({ status: 'failed', reason: 'no_candidate_fragments', chapterIndex: 0 });

    await expect(service.advanceNarrationToText(reading)).resolves.toBe(true);
    expect(bookRepo.advanceNarrationMarker).toHaveBeenCalledWith(
      expect.objectContaining({ mediaOverlayFragment: 'OPS/chapter.xhtml#first', mediaOverlaySectionIndex: 1 }),
    );
  });

  it('carries the marker to the last narrated sentence for a page past the narration', async () => {
    const { service, bookRepo, positionConverter } = makeNarrationFixture(marker('first'));
    positionConverter.nearestFragmentForPosition.mockResolvedValueOnce({ status: 'failed', reason: 'no_candidate_fragments', chapterIndex: 5 });

    await expect(service.advanceNarrationToText(reading)).resolves.toBe(true);
    expect(bookRepo.advanceNarrationMarker).toHaveBeenCalledWith(expect.objectContaining({ mediaOverlayFragment: 'OPS/chapter.xhtml#second' }));
  });
});

describe('AudiobookEbookProgressSyncService narration after a reset', () => {
  const RESET_AT = new Date('2026-10-17T16:00:00.000Z');

  function makeResetFixture() {
    const fixture = makeFixture(100, makeFiles());
    const startNarrationAfterReset = vi.fn().mockResolvedValue(true);
    Object.assign(fixture.bookRepo, { startNarrationAfterReset });
    return { ...fixture, startNarrationAfterReset };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockStat.mockResolvedValue({ mtimeMs: 1234 } as never);
    mockBuildPlaylist.mockResolvedValue(makePlaylist());
  });

  // A player paused before the reset compares its own marker with this one, so it asks first.
  it('leaves each read-along on its first narrated sentence, stamped with the reset', async () => {
    const { service, startNarrationAfterReset } = makeResetFixture();

    await service.startNarrationAfterReset({ userId: 7, bookId: 5, resetAt: RESET_AT });

    expect(startNarrationAfterReset).toHaveBeenCalledOnce();
    expect(startNarrationAfterReset).toHaveBeenCalledWith({
      userId: 7,
      fileId: 30,
      mediaOverlayFragment: 'OPS/chapter.xhtml#first',
      mediaOverlaySectionIndex: 0,
      resetAt: RESET_AT,
    });
  });

  it('leaves a read-along alone when only another file was reset', async () => {
    const { service, startNarrationAfterReset } = makeResetFixture();

    await service.startNarrationAfterReset({ userId: 7, bookId: 5, fileIds: [20], resetAt: RESET_AT });

    expect(startNarrationAfterReset).not.toHaveBeenCalled();
  });

  it('reports a failure without throwing', async () => {
    const { service, startNarrationAfterReset } = makeResetFixture();
    mockBuildPlaylist.mockRejectedValueOnce(new Error('unreadable package'));

    await expect(service.startNarrationAfterReset({ userId: 7, bookId: 5, resetAt: RESET_AT })).resolves.toBeUndefined();
    expect(startNarrationAfterReset).not.toHaveBeenCalled();
  });
});

describe('AudiobookEbookProgressSyncService chosen position', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStat.mockResolvedValue({ mtimeMs: 1234 } as never);
    mockBuildPlaylist.mockResolvedValue(makePlaylist());
  });

  function makeChosenFixture(audioDuration: number | null = 100, syncFiles = makeFiles(audioDuration)) {
    const fixture = makeFixture(audioDuration ?? 0, syncFiles);
    const percentageToPositions = vi.fn().mockResolvedValue({ status: 'repaired', cfi: 'epubcfi(/6/2!/4/2)', koreaderProgress: '/body/text' });
    Object.assign(fixture.positionConverter, { percentageToPositions });
    fixture.positionConverter.cfiToPercentage.mockResolvedValue(48.2);
    return { ...fixture, percentageToPositions };
  }

  describe('on a book read slower than its text runs', () => {
    const READ_ALONG = 30;
    const listen = {
      userId: 7,
      bookId: 5,
      currentFileId: 10,
      positionSeconds: 550,
      percentage: 55,
      writer: { writtenBy: 'session:9', seenAt: null },
    };
    const marker = { positionSeconds: 150, mediaOverlayFragment: 'OPS/chapter.xhtml#b', mediaOverlaySectionIndex: 0 };

    it('copies the audiobook to the text as a share of the text', async () => {
      mockBuildPlaylist.mockResolvedValue(makeGappedPlaylist());
      const { service, bookRepo } = makeChosenFixture(1000);

      await service.syncFromAudioProgress(listen as never);

      const copies = bookRepo.upsertSyncedEpubProgressIfNewer.mock.calls.map(([copy]) => [copy.fileId, copy.percentage]);
      expect(copies).toEqual([
        [20, 48.2],
        [READ_ALONG, 48.2],
      ]);
    });

    it('keeps the figure of the audio at its end, which is what finishes a book', async () => {
      mockBuildPlaylist.mockResolvedValue(makeGappedPlaylist());
      const { service, bookRepo } = makeChosenFixture(1000);

      await service.syncFromAudioProgress({ ...listen, positionSeconds: 1000, percentage: 100 } as never);

      expect(bookRepo.upsertSyncedEpubProgressIfNewer.mock.calls.map(([copy]) => copy.percentage)).toEqual([100, 100]);
    });

    it('measures a narration by its sentence, or by its seconds without one', async () => {
      mockBuildPlaylist.mockResolvedValue(makeGappedPlaylist());
      const { service, positionConverter } = makeChosenFixture(1000);
      const at = async (place: object) => (await service.narrationClockPosition({ bookId: 5, bookFileId: READ_ALONG, ...place }))?.textPercentage;

      await expect(at(marker)).resolves.toBe(48.2);
      await expect(at({ positionSeconds: 150 })).resolves.toBe(48.2);
      expect(positionConverter.fragmentToPositions).toHaveBeenLastCalledWith(expect.objectContaining({ fragment: 'b' }));
      await expect(service.narrationClockPosition({ bookId: 5, bookFileId: READ_ALONG })).resolves.toBeNull();
    });

    it('lets an audiobook save past a row that still holds the share of the audio', async () => {
      mockBuildPlaylist.mockResolvedValue(makeGappedPlaylist());
      const { service, bookRepo } = makeChosenFixture(1000);
      const stamp = new Date('2026-12-23T21:00:00.000Z');
      bookRepo.findProgress.mockResolvedValue({
        ...marker,
        bookFileId: READ_ALONG,
        percentage: 55,
        cfi: 'epubcfi(/6/2!/4/2)',
        narrationPercentage: 55,
        textWrittenBy: 'session:4',
        narrationWrittenBy: 'session:4',
        updatedAt: stamp,
        textUpdatedAt: stamp,
        narrationUpdatedAt: stamp,
      });

      await expect(service.syncFromAudioProgress(listen as never)).resolves.toBe(true);
      expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledWith(expect.objectContaining({ fileId: READ_ALONG, percentage: 48.2 }));
    });

    it('starts a finished book over by the start of its audio, wherever its first sentence stands', async () => {
      mockBuildPlaylist.mockResolvedValue(makeGappedPlaylist());
      const { service, bookRepo } = makeChosenFixture(1000);
      const stamp = new Date('2026-12-23T21:00:00.000Z');
      bookRepo.findProgress.mockResolvedValue({
        ...marker,
        bookFileId: READ_ALONG,
        percentage: 100,
        cfi: null,
        narrationPercentage: 100,
        textWrittenBy: 'session:4',
        narrationWrittenBy: 'session:4',
        updatedAt: stamp,
        textUpdatedAt: stamp,
        narrationUpdatedAt: stamp,
      });

      await service.syncFromAudioProgress({ ...listen, positionSeconds: 0, percentage: 0 } as never);
      expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledTimes(2);

      await expect(service.syncFromAudioProgress(listen as never)).resolves.toBe(false);
      expect(bookRepo.upsertSyncedEpubProgressIfNewer).toHaveBeenCalledTimes(2);
    });

    // The last sentence is stored as the end of the audio, 99.6, with pages of notes still behind it.
    it('measures a narration that reached its end, but leaves a finished one finished', async () => {
      mockBuildPlaylist.mockResolvedValue(makeGappedPlaylist());
      const { service } = makeChosenFixture(1000);
      const row = (percentage: number) =>
        ({ ...marker, bookFileId: READ_ALONG, percentage, cfi: 'epubcfi(/6/2!/4/2)', narrationPercentage: percentage }) as never;

      for (const half of ['text', 'narration'] as const) {
        await expect(service.storedOnTextScale(5, row(99.6), half)).resolves.toMatchObject({ percentage: 48.2 });
        await expect(service.storedOnTextScale(5, row(100), half)).resolves.toMatchObject({ percentage: 100 });
      }
    });
  });

  it('carries a place in the text to the narration, the other copies and the audiobook', async () => {
    mockBuildPlaylist.mockResolvedValue(makeGappedPlaylist());
    const { service, bookRepo, positionConverter } = makeChosenFixture(1000);
    positionConverter.nearestFragmentForPosition.mockResolvedValue({ status: 'exact', fragment: 'b', chapterIndex: 0 });

    const places = await service.placeChosenPosition({ userId: 7, bookId: 5, bookFileId: 30, percentage: 63.46 });

    expect(places).toEqual({
      texts: [
        {
          fileId: 30,
          percentage: 63.46,
          cfi: 'epubcfi(/6/2!/4/2)',
          koreaderProgress: '/body/text',
          narration: {
            percentage: 63.46,
            positionSeconds: 100,
            mediaOverlayFragment: 'OPS/chapter.xhtml#b',
            mediaOverlaySectionIndex: 0,
          },
        },
        expect.objectContaining({ fileId: 20, percentage: 63.46, cfi: 'epubcfi(20-b)', narration: null }),
      ],
      audio: { currentFileId: 10, positionSeconds: 500, percentage: 50 },
      left: [],
    });
    expect(bookRepo.upsertAudioProgress).not.toHaveBeenCalled();
    expect(bookRepo.upsertSyncedEpubProgressIfNewer).not.toHaveBeenCalled();
  });

  it('carries a place in the audiobook to every copy of the text', async () => {
    mockBuildPlaylist.mockResolvedValue(makeGappedPlaylist());
    const { service } = makeChosenFixture(1000);

    const places = await service.placeChosenPosition({ userId: 7, bookId: 5, bookFileId: 10, percentage: 55 });

    expect(places?.audio).toEqual({ currentFileId: 10, positionSeconds: 550, percentage: 55 });
    expect(places?.left).toEqual([]);
    expect(places?.texts).toEqual([
      expect.objectContaining({ fileId: 20, cfi: 'epubcfi(20-b)', narration: null }),
      expect.objectContaining({
        fileId: 30,
        percentage: 48.2,
        narration: { percentage: 48.2, positionSeconds: 150, mediaOverlayFragment: 'OPS/chapter.xhtml#b', mediaOverlaySectionIndex: 0 },
      }),
    ]);
  });

  it('keeps the text place and names what stays when the narration cannot be matched to it', async () => {
    const { service, positionConverter } = makeChosenFixture();
    positionConverter.nearestFragmentForPosition.mockResolvedValue({ status: 'failed', reason: 'chapter_unavailable' } as never);

    const places = await service.placeChosenPosition({ userId: 7, bookId: 5, bookFileId: 30, percentage: 63.46 });

    expect(places?.texts).toEqual([expect.objectContaining({ fileId: 30, percentage: 63.46, narration: null })]);
    expect(places?.audio).toBeNull();
    expect(places?.left).toEqual(['text', 'narration', 'audio']);
  });

  it('still sets the percentage when the exact place in the text cannot be found', async () => {
    const { service, percentageToPositions } = makeChosenFixture();
    percentageToPositions.mockResolvedValue({ status: 'failed', reason: 'spine_unavailable' });

    const places = await service.placeChosenPosition({ userId: 7, bookId: 5, bookFileId: 20, percentage: 40 });

    expect(places?.texts).toEqual([{ fileId: 20, percentage: 40, cfi: null, koreaderProgress: null, narration: null }]);
    expect(places?.left).toEqual(['text', 'narration', 'audio']);
  });

  it('moves only the half that was chosen when the reader keeps text and audio apart', async () => {
    const { service, bookRepo } = makeChosenFixture();
    bookRepo.findReadAloudSyncMode.mockResolvedValue('disabled');

    const text = await service.placeChosenPosition({ userId: 7, bookId: 5, bookFileId: 20, percentage: 40 });
    const audio = await service.placeChosenPosition({ userId: 7, bookId: 5, bookFileId: 10, percentage: 40 });

    expect(text).toEqual(expect.objectContaining({ audio: null, left: ['text', 'narration', 'audio'] }));
    expect(text?.texts.map((place) => place.fileId)).toEqual([20]);
    expect(audio).toEqual({ texts: [], audio: { currentFileId: 10, positionSeconds: 40, percentage: 40 }, left: ['text', 'narration'] });
  });

  it('keeps the chosen half when the read-along file cannot be read', async () => {
    mockStat.mockRejectedValue(new Error('gone'));
    const { service } = makeChosenFixture();

    const places = await service.placeChosenPosition({ userId: 7, bookId: 5, bookFileId: 10, percentage: 40 });

    expect(places).toEqual({ texts: [], audio: { currentFileId: 10, positionSeconds: 40, percentage: 40 }, left: ['text', 'narration'] });
  });

  it('has no place for an audiobook of unknown length or for a file of another book', async () => {
    const { service } = makeChosenFixture(null);

    await expect(service.placeChosenPosition({ userId: 7, bookId: 5, bookFileId: 10, percentage: 40 })).resolves.toBeNull();
    await expect(service.placeChosenPosition({ userId: 7, bookId: 5, bookFileId: 99, percentage: 40 })).resolves.toBeNull();
  });
});
