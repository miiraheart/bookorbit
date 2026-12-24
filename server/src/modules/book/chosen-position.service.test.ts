import { UnprocessableEntityException } from '@nestjs/common';
import { Permission } from '@bookorbit/types';

import { ChosenPositionService, holdsChosenPosition } from './chosen-position.service';

const PLACES = {
  texts: [{ fileId: 24522, percentage: 63.46, cfi: 'epubcfi(/6/20)', koreaderProgress: null, narration: null }],
  audio: { currentFileId: 24520, positionSeconds: 1300, percentage: 67.05 },
  left: ['narration'],
};

function makeUser(permissions: Permission[] = []) {
  return { id: 7, isSuperuser: false, permissions, sessionId: 4 } as never;
}

function makeFixture() {
  const bookRepo = {
    findAudioEbookProgressSyncFiles: vi.fn().mockResolvedValue({
      primaryFileId: 24522,
      files: [
        { id: 24520, format: 'm4b' },
        { id: 24522, format: 'epub' },
        { id: 24523, format: 'pdf' },
      ],
    }),
    saveChosenPosition: vi.fn().mockResolvedValue(undefined),
    findAudioProgress: vi.fn().mockResolvedValue({ percentage: 29.75 }),
    findProgress: vi.fn().mockResolvedValue({ percentage: 29.97, narrationPercentage: 45 }),
    findLibraryIdByBookId: vi.fn().mockResolvedValue(3),
  };
  const bookService = {
    syncKoboReadingStateForExternalProgress: vi.fn().mockResolvedValue(undefined),
    autoUpdateReadStatusForProgress: vi.fn().mockResolvedValue(undefined),
  };
  const progressSync = { placeChosenPosition: vi.fn().mockResolvedValue(PLACES) };
  return { bookRepo, bookService, progressSync, service: new ChosenPositionService(bookRepo as never, bookService as never, progressSync as never) };
}

describe('ChosenPositionService', () => {
  it('names the file to open and the halves that move', async () => {
    const { service, progressSync } = makeFixture();

    const placed = await service.place(6672, { bookFileId: 24522, format: 'epub', percentage: 63.46 }, makeUser());

    expect(progressSync.placeChosenPosition).toHaveBeenCalledWith({ userId: 7, bookId: 6672, bookFileId: 24522, percentage: 63.46 });
    expect(placed).toEqual({ fileId: 24522, format: 'epub', percentage: 63.46, places: PLACES, moved: ['text', 'audio'] });
  });

  it('opens the file of the same format when the session has none left', async () => {
    const { service } = makeFixture();

    await expect(service.place(6672, { bookFileId: null, format: 'M4B', percentage: 30 }, makeUser())).resolves.toEqual(
      expect.objectContaining({ fileId: 24520, format: 'm4b' }),
    );
  });

  it.each([
    ['a file of another book', { bookFileId: 1, format: 'epub', percentage: 30 }],
    ['a PDF', { bookFileId: 24523, format: 'pdf', percentage: 30 }],
    ['a session without a file or a format', { bookFileId: null, format: null, percentage: 30 }],
  ])('refuses %s', async (_case, position) => {
    const { service, progressSync } = makeFixture();

    await expect(service.place(6672, position, makeUser())).rejects.toThrow(UnprocessableEntityException);
    expect(progressSync.placeChosenPosition).not.toHaveBeenCalled();
  });

  it('refuses a position the file cannot hold', async () => {
    const { service, progressSync } = makeFixture();
    progressSync.placeChosenPosition.mockResolvedValue(null);

    await expect(service.place(6672, { bookFileId: 24520, format: 'm4b', percentage: 30 }, makeUser())).rejects.toThrow(UnprocessableEntityException);
  });

  it('saves under the sign-in that chose, in the transaction it is given', async () => {
    const { service, bookRepo } = makeFixture();
    const placed = await service.place(6672, { bookFileId: 24522, format: 'epub', percentage: 63.46 }, makeUser());
    const tx = {} as never;

    await service.save(6672, placed, makeUser(), tx);

    expect(bookRepo.saveChosenPosition).toHaveBeenCalledWith(
      { userId: 7, bookId: 6672, texts: PLACES.texts, audio: PLACES.audio, chosenAt: expect.any(Date), writtenBy: 'session:4' },
      tx,
    );
  });

  it('moves the Kobo bookmark only for a reader who may sync one, and never reports a reread', async () => {
    const { service, bookService } = makeFixture();
    const placed = await service.place(6672, { bookFileId: 24522, format: 'epub', percentage: 63.46 }, makeUser());

    await service.announce(6672, placed, makeUser());
    expect(bookService.syncKoboReadingStateForExternalProgress).not.toHaveBeenCalled();
    expect(bookService.autoUpdateReadStatusForProgress).toHaveBeenCalledWith(7, { bookId: 6672, libraryId: 3 }, 63.46);

    await service.announce(6672, placed, makeUser([Permission.KoboSync]));
    expect(bookService.syncKoboReadingStateForExternalProgress).toHaveBeenCalledWith(7, 24522, 63.46);
  });

  it('continues only formats the reader or the player opens', () => {
    expect(['epub', 'M4B', 'kepub', 'pdf', 'cbz', '', null].filter(holdsChosenPosition)).toEqual(['epub', 'M4B']);
  });

  it('recognises the saved position by the half the session was made on', async () => {
    const { service, bookRepo } = makeFixture();
    const isCurrent = (bookFileId: number, percentage: number) => service.isCurrent(6672, { bookFileId, format: null, percentage }, makeUser());

    await expect(isCurrent(24520, 30)).resolves.toBe(true);
    await expect(isCurrent(24520, 63.46)).resolves.toBe(false);
    await expect(isCurrent(24522, 30)).resolves.toBe(true);
    await expect(isCurrent(24522, 45)).resolves.toBe(true);
    await expect(isCurrent(24522, 63.46)).resolves.toBe(false);

    bookRepo.findAudioProgress.mockResolvedValue(null);
    await expect(isCurrent(24520, 0)).resolves.toBe(false);
  });
});
