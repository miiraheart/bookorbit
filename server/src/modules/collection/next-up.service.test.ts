import { BadRequestException } from '@nestjs/common';

import { EMPTY_CONTENT_FILTER_RULES } from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
import type { NextUpEntry } from './next-up.repository';
import { NextUpService } from './next-up.service';

const user = {
  id: 1,
  username: 'reader',
  name: 'Reader',
  email: null,
  active: true,
  isSuperuser: false,
  isDefaultPassword: false,
  tokenVersion: 1,
  settings: {},
  avatarUrl: null,
  provisioningMethod: 'local',
  permissions: [],
  contentFilters: EMPTY_CONTENT_FILTER_RULES,
} as RequestUser;

function entry(bookId: number, position: number, workKey = `b${bookId}`): NextUpEntry {
  return { bookId, position, workKey };
}

function makeService() {
  const repo = {
    findStoredCollectionId: vi.fn().mockResolvedValue(7),
    storeCollectionId: vi.fn(),
    isOwnedCollection: vi.fn().mockResolvedValue(true),
    findOwnedCollectionIdByName: vi.fn().mockResolvedValue(null),
    insertCollection: vi.fn(),
    findEntries: vi.fn().mockResolvedValue([]),
    findWorkKeys: vi.fn().mockResolvedValue(new Map()),
    findMemberBookIds: vi.fn().mockResolvedValue([]),
    appendBooks: vi.fn(),
    placeBooks: vi.fn(),
    removeBooks: vi.fn().mockResolvedValue(0),
    removeWorksForUser: vi.fn().mockResolvedValue(0),
  };
  const bookService = { resolveSelectionToIds: vi.fn() };
  const bookChanges = { notify: vi.fn() };
  const service = new NextUpService(repo as never, bookService as never, bookChanges as never);
  return { service, repo, bookService, bookChanges };
}

describe('NextUpService', () => {
  describe('queue collection', () => {
    it('reads an empty queue without creating a collection', async () => {
      const { service, repo } = makeService();
      repo.findStoredCollectionId.mockResolvedValue(null);

      await expect(service.getState(user)).resolves.toEqual({ collectionId: null, bookIds: [], memberBookIds: [] });
      expect(repo.insertCollection).not.toHaveBeenCalled();
      expect(repo.storeCollectionId).not.toHaveBeenCalled();
    });

    it('creates the queue on the first add and remembers its id', async () => {
      const { service, repo, bookService } = makeService();
      repo.findStoredCollectionId.mockResolvedValue(null);
      repo.insertCollection.mockResolvedValue(42);
      bookService.resolveSelectionToIds.mockResolvedValue([5]);

      const state = await service.addBooks({ bookIds: [5] }, 'end', user);

      expect(repo.insertCollection).toHaveBeenCalledWith(1, 'Next Up', 'ListOrdered');
      expect(repo.storeCollectionId).toHaveBeenCalledWith(1, 42);
      expect(repo.appendBooks).toHaveBeenCalledWith(42, [5]);
      expect(state.collectionId).toBe(42);
    });

    it('follows a renamed queue by its stored id', async () => {
      const { service, repo } = makeService();

      await service.getState(user);

      expect(repo.findOwnedCollectionIdByName).not.toHaveBeenCalled();
      expect(repo.findEntries).toHaveBeenCalledWith(7);
    });

    it('ignores a stored id the user does not own and adopts an owned "Next Up" collection', async () => {
      const { service, repo } = makeService();
      repo.isOwnedCollection.mockResolvedValue(false);
      repo.findOwnedCollectionIdByName.mockResolvedValue(9);

      const state = await service.getState(user);

      expect(state.collectionId).toBe(9);
      expect(repo.storeCollectionId).toHaveBeenCalledWith(1, 9);
    });

    it('recreates a deleted queue on the next add, reusing a same-named collection on conflict', async () => {
      const { service, repo, bookService } = makeService();
      repo.isOwnedCollection.mockResolvedValue(false);
      repo.findOwnedCollectionIdByName.mockResolvedValueOnce(null).mockResolvedValueOnce(11);
      repo.insertCollection.mockResolvedValue(null);
      bookService.resolveSelectionToIds.mockResolvedValue([5]);

      const state = await service.addBooks({ bookIds: [5] }, 'end', user);

      expect(state.collectionId).toBe(11);
      expect(repo.storeCollectionId).toHaveBeenCalledWith(1, 11);
    });
  });

  describe('linked editions', () => {
    it('lists one book per work in queue order', async () => {
      const { service, repo } = makeService();
      repo.findEntries.mockResolvedValue([entry(3, 1, 'g1'), entry(4, 2), entry(8, 3, 'g1')]);
      repo.findMemberBookIds.mockResolvedValue([3, 4, 8, 9]);

      await expect(service.getState(user)).resolves.toEqual({ collectionId: 7, bookIds: [3, 4], memberBookIds: [3, 4, 8, 9] });
    });

    it('does not append a second edition of a queued work, nor two editions from one request', async () => {
      const { service, repo, bookService } = makeService();
      repo.findEntries.mockResolvedValue([entry(3, 10, 'g1')]);
      bookService.resolveSelectionToIds.mockResolvedValue([8, 20, 21]);
      repo.findWorkKeys.mockResolvedValue(
        new Map([
          [8, 'g1'],
          [20, 'g2'],
          [21, 'g2'],
        ]),
      );

      await service.addBooks({ bookIds: [8, 20, 21] }, 'end', user);

      expect(repo.appendBooks).toHaveBeenCalledWith(7, [20]);
    });

    it('play next moves the queued edition of a work to the top instead of adding another', async () => {
      const { service, repo, bookService } = makeService();
      repo.findEntries.mockResolvedValue([entry(1, 100), entry(3, 101, 'g1')]);
      bookService.resolveSelectionToIds.mockResolvedValue([8, 30]);
      repo.findWorkKeys.mockResolvedValue(
        new Map([
          [8, 'g1'],
          [30, 'b30'],
        ]),
      );

      await service.addBooks({ bookIds: [8, 30] }, 'next', user);

      expect(repo.placeBooks).toHaveBeenCalledWith(7, [
        { bookId: 3, position: 98 },
        { bookId: 30, position: 99 },
      ]);
      expect(repo.appendBooks).not.toHaveBeenCalled();
    });

    it('removing any edition removes every queued edition of the work', async () => {
      const { service, repo, bookChanges } = makeService();
      repo.findEntries.mockResolvedValue([entry(3, 1, 'g1'), entry(4, 2), entry(8, 3, 'g1')]);
      repo.findWorkKeys.mockResolvedValue(new Map([[9, 'g1']]));
      repo.removeBooks.mockResolvedValue(2);

      await service.removeBooks([9], user);

      expect(repo.removeBooks).toHaveBeenCalledWith(7, [3, 8]);
      expect(bookChanges.notify).toHaveBeenCalledWith({ userId: 1 });
    });
  });

  it('rejects an add that would grow the queue past its cap', async () => {
    const { service, repo, bookService } = makeService();
    repo.findEntries.mockResolvedValue(Array.from({ length: 500 }, (_, index) => entry(index + 1, index + 1)));
    bookService.resolveSelectionToIds.mockResolvedValue([9001]);

    await expect(service.addBooks({ bookIds: [9001] }, 'end', user)).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.appendBooks).not.toHaveBeenCalled();
  });

  it('rejects a selection larger than the cap before looking anything up', async () => {
    const { service, repo, bookService } = makeService();
    bookService.resolveSelectionToIds.mockResolvedValue(Array.from({ length: 501 }, (_, index) => index + 1));

    await expect(service.addBooks({ bookIds: [1] }, 'end', user)).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.findWorkKeys).not.toHaveBeenCalled();
  });

  describe('reorder', () => {
    it('hands the submitted books their own positions back in the new order', async () => {
      const { service, repo } = makeService();
      repo.findEntries.mockResolvedValue([entry(1, 10), entry(2, 20), entry(3, 30), entry(4, 40)]);

      await service.reorder([3, 1], user);

      expect(repo.placeBooks).toHaveBeenCalledWith(7, [
        { bookId: 3, position: 10 },
        { bookId: 1, position: 30 },
      ]);
    });

    it('rejects books that are not queued and duplicate ids', async () => {
      const { service, repo } = makeService();
      repo.findEntries.mockResolvedValue([entry(1, 10)]);

      await expect(service.reorder([1, 2], user)).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.reorder([1, 1], user)).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.placeBooks).not.toHaveBeenCalled();
    });
  });

  describe('removeFinished', () => {
    it('removes the finished work and announces the change', async () => {
      const { service, repo, bookChanges } = makeService();
      repo.removeWorksForUser.mockResolvedValue(1);

      await service.removeFinished(1, [5]);

      expect(repo.removeWorksForUser).toHaveBeenCalledWith(1, [5]);
      expect(bookChanges.notify).toHaveBeenCalledWith({ userId: 1 });
    });

    it('swallows failures so a status change never fails', async () => {
      const { service, repo } = makeService();
      repo.removeWorksForUser.mockRejectedValue(new Error('db down'));

      await expect(service.removeFinished(1, [5])).resolves.toBeUndefined();
    });
  });
});
