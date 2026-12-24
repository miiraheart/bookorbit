import { NotFoundException, UnprocessableEntityException } from '@nestjs/common';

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

function makeFixture(session: Partial<typeof SESSION> | { endProgress: null } | null = SESSION) {
  const repo = { findSessionPosition: vi.fn().mockResolvedValue(session && { ...SESSION, ...session }) };
  const bookService = { verifyBookAccess: vi.fn().mockResolvedValue(undefined) };
  const chosenPosition = {
    place: vi.fn().mockResolvedValue(PLACED),
    save: vi.fn().mockResolvedValue(undefined),
    announce: vi.fn().mockResolvedValue(undefined),
  };
  return {
    repo,
    bookService,
    chosenPosition,
    service: new SessionPositionService(repo as never, bookService as never, chosenPosition as never),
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
