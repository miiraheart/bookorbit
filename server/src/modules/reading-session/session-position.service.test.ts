import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';

import { SessionPositionService } from './session-position.service';

const USER = { id: 7 } as never;
const SESSION = { id: 1289, bookFileId: 24522, format: 'epub', endProgress: 63.46 };
const PLACED = {
  fileId: 24522,
  format: 'epub',
  percentage: 63.46,
  places: { texts: [], audio: null, left: ['audio'] },
  moved: ['text', 'narration'],
};

const WEB = { ...SESSION, endedAt: new Date('2026-12-22T21:00:00.000Z') };
const PHONE = { id: 1290, bookFileId: 24520, format: 'm4b', endProgress: 30, endedAt: new Date('2026-12-23T21:00:00.000Z') };
const TX = { transaction: true };
const STAMPS = { texts: new Map(), audioRevision: 8 };

function makeFixture(session: Partial<typeof SESSION> | { endProgress: null } | null = SESSION) {
  const repo = {
    findSessionPosition: vi.fn().mockResolvedValue(session && { ...SESSION, ...session }),
    findLatestSessionPositions: vi.fn().mockResolvedValue([PHONE, WEB]),
  };
  const sessions = {
    deleteSessionByBook: vi.fn(async (_book: number, _session: number, _user: unknown, within?: (tx: unknown) => Promise<void>) => within?.(TX)),
  };
  const bookService = { verifyBookAccess: vi.fn().mockResolvedValue(undefined) };
  const chosenPosition = {
    place: vi.fn().mockResolvedValue(PLACED),
    save: vi.fn().mockResolvedValue(undefined),
    announce: vi.fn().mockResolvedValue(undefined),
    isCurrent: vi.fn().mockResolvedValue(true),
    sourceOf: vi.fn((_book: number, position: { format: string; bookFileId: number }) =>
      Promise.resolve(position.format === 'm4b' ? 'audio' : position.bookFileId),
    ),
    moves: vi.fn().mockReturnValue(true),
    movesTogether: vi.fn().mockResolvedValue(true),
    storedStamps: vi.fn().mockResolvedValue(STAMPS),
  };
  return {
    repo,
    bookService,
    chosenPosition,
    sessions,
    service: new SessionPositionService(repo as never, bookService as never, chosenPosition as never, sessions as never),
  };
}

describe('SessionPositionService continueFrom', () => {
  it('sets the book to where the session ended and says what moved and what stayed', async () => {
    const { service, repo, chosenPosition } = makeFixture();

    await expect(service.continueFrom(6672, 1289, USER)).resolves.toEqual({
      fileId: 24522,
      format: 'epub',
      percentage: 63.46,
      moved: ['text', 'narration'],
      left: ['audio'],
    });
    expect(repo.findSessionPosition).toHaveBeenCalledWith(7, 6672, 1289);
    expect(chosenPosition.place).toHaveBeenCalledWith(6672, expect.objectContaining({ bookFileId: 24522, format: 'epub', percentage: 63.46 }), USER);
    expect(chosenPosition.save).toHaveBeenCalledWith(6672, PLACED, USER);
    expect(chosenPosition.announce).toHaveBeenCalledWith(6672, PLACED, USER);
  });

  it('does not find a session of another reader or book', async () => {
    const { service, chosenPosition } = makeFixture(null);

    await expect(service.continueFrom(6672, 1289, USER)).rejects.toThrow(NotFoundException);
    expect(chosenPosition.save).not.toHaveBeenCalled();
  });

  it('refuses a session without an end position', async () => {
    const { service, chosenPosition } = makeFixture({ endProgress: null });

    await expect(service.continueFrom(6672, 1289, USER)).rejects.toThrow(UnprocessableEntityException);
    expect(chosenPosition.place).not.toHaveBeenCalled();
  });

  it('checks access to the book before anything is read', async () => {
    const { service, repo, bookService } = makeFixture();
    bookService.verifyBookAccess.mockRejectedValue(new NotFoundException());

    await expect(service.continueFrom(6672, 1289, USER)).rejects.toThrow(NotFoundException);
    expect(repo.findSessionPosition).not.toHaveBeenCalled();
  });
});

describe('SessionPositionService deleting a session', () => {
  it('offers the web session at 63.46 when the phone session at 30 holds the position', async () => {
    const { service, chosenPosition } = makeFixture();

    await expect(service.previewDeletion(6672, 1290, USER)).resolves.toEqual({
      holdsPosition: true,
      previous: { sessionId: 1289, endProgress: 63.46, endedAt: '2026-12-22T21:00:00.000Z' },
    });
    expect(chosenPosition.isCurrent).toHaveBeenCalledWith(6672, expect.objectContaining({ bookFileId: 24520, percentage: 30 }), USER);
  });

  it('says the position stays for an older session, or once the book has moved on', async () => {
    const { service, chosenPosition } = makeFixture();
    const stays = { holdsPosition: false, previous: null };

    await expect(service.previewDeletion(6672, 1289, USER)).resolves.toEqual(stays);
    chosenPosition.isCurrent.mockResolvedValue(false);
    await expect(service.previewDeletion(6672, 1290, USER)).resolves.toEqual(stays);
  });

  it('has nowhere to go back to when no earlier session ended in a file that opens', async () => {
    const { service, chosenPosition } = makeFixture();
    chosenPosition.place.mockRejectedValue(new UnprocessableEntityException());

    await expect(service.previewDeletion(6672, 1290, USER)).resolves.toEqual({ holdsPosition: true, previous: null });
    await expect(service.deleteAndRestore(6672, 1290, USER)).rejects.toThrow(ConflictException);
  });

  it('skips an earlier session that would leave the half of the deleted one where it is', async () => {
    const { service, repo, chosenPosition } = makeFixture();
    repo.findLatestSessionPositions.mockResolvedValue([PHONE, WEB, { ...PHONE, id: 1200, endProgress: 25 }]);
    chosenPosition.moves.mockReturnValueOnce(false);

    await expect(service.previewDeletion(6672, 1290, USER)).resolves.toMatchObject({ previous: { sessionId: 1200, endProgress: 25 } });
    expect(chosenPosition.moves).toHaveBeenCalledWith(PLACED, 'audio');
  });

  it('deletes the phone session and restores 63.46 in one transaction', async () => {
    const { service, chosenPosition, sessions } = makeFixture();

    await expect(service.deleteAndRestore(6672, 1290, USER)).resolves.toEqual(expect.objectContaining({ fileId: 24522, percentage: 63.46 }));

    expect(chosenPosition.place).toHaveBeenCalledWith(6672, expect.objectContaining({ bookFileId: 24522, percentage: 63.46 }), USER);
    expect(sessions.deleteSessionByBook).toHaveBeenCalledWith(6672, 1290, USER, expect.any(Function));
    expect(chosenPosition.save).toHaveBeenCalledExactlyOnceWith(6672, PLACED, USER, { tx: TX, expected: STAMPS });
  });

  it('goes back only within the half of the deleted session when text and audio are kept apart', async () => {
    const { service, repo, chosenPosition } = makeFixture();
    chosenPosition.movesTogether.mockResolvedValue(false);
    await expect(service.previewDeletion(6672, 1290, USER)).resolves.toEqual({ holdsPosition: true, previous: null });

    repo.findLatestSessionPositions.mockResolvedValue([PHONE, WEB, { ...PHONE, id: 1200, bookFileId: 24521, endProgress: 25 }]);
    await expect(service.previewDeletion(6672, 1290, USER)).resolves.toMatchObject({ previous: { sessionId: 1200, endProgress: 25 } });
  });

  it('deletes nothing when the position has moved on or the earlier place cannot be found', async () => {
    const { service, chosenPosition, sessions } = makeFixture();
    chosenPosition.isCurrent.mockResolvedValueOnce(false);
    await expect(service.deleteAndRestore(6672, 1290, USER)).rejects.toThrow(ConflictException);

    chosenPosition.place.mockRejectedValue(new Error('unreadable file'));
    await expect(service.deleteAndRestore(6672, 1290, USER)).rejects.toThrow('unreadable file');
    expect(sessions.deleteSessionByBook).not.toHaveBeenCalled();
  });

  it('does not preview a session of another reader', async () => {
    const { service } = makeFixture(null);

    await expect(service.previewDeletion(6672, 1290, USER)).rejects.toThrow(NotFoundException);
  });
});
