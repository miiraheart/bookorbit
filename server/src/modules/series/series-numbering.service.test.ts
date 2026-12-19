import 'reflect-metadata';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { EMPTY_CONTENT_FILTER_RULES } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { SeriesNumberingService, bookFolderName } from './series-numbering.service';

function makeUser(overrides: Partial<RequestUser> = {}): RequestUser {
  return {
    id: 7,
    username: 'editor',
    name: 'Editor',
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
    ...overrides,
  };
}

const WOT = { seriesId: 7367, seriesName: 'The Wheel of Time' };

function makeService() {
  const repo = {
    findUnnumberedForBook: vi.fn(),
    findUnnumberedInSeries: vi.fn(),
    findStillUnnumbered: vi.fn().mockResolvedValue(new Set<number>()),
  };
  const libraryService = { findEditableLibraryIds: vi.fn().mockResolvedValue([14, 19]) };
  const bookService = { updateMetadata: vi.fn().mockResolvedValue({}) };
  const locks = { getLockedFieldsMap: vi.fn().mockResolvedValue(new Map()) };
  const memberships = { findByBookId: vi.fn() };
  const service = new SeriesNumberingService(repo as never, libraryService as never, bookService as never, locks as never, memberships as never);
  return { service, repo, libraryService, bookService, locks, memberships };
}

function membership(seriesId: number, seriesName: string, seriesIndex: string | null) {
  return { seriesId, seriesName, seriesIndex, unit: null, volumeIndex: null, displayOrder: 0, expectedBookCount: null };
}

describe('SeriesNumberingService', () => {
  describe('suggestForBook', () => {
    it('offers what the title and folder say for each series the book has no position in', async () => {
      const { service, repo } = makeService();
      repo.findUnnumberedForBook.mockResolvedValue([
        {
          bookId: 2172,
          title: 'The Wheel of Time Book 7 - A Crown of Swords',
          folderPath: '/books/audiobook-downloads/07 A Crown of Swords',
          ...WOT,
        },
      ]);

      await expect(service.suggestForBook(makeUser(), 2172)).resolves.toEqual({
        bookId: 2172,
        memberships: [{ ...WOT, singleVolumeName: false, suggestions: [{ value: '7', sources: ['title', 'folder'], evidence: 'Book 7' }] }],
      });
      expect(repo.findUnnumberedForBook).toHaveBeenCalledWith({ bookId: 2172, libraryIds: [14, 19], contentFilters: EMPTY_CONTENT_FILTER_RULES });
    });

    it('offers nothing for a book whose positions are all set, because no row comes back', async () => {
      const { service, repo } = makeService();
      repo.findUnnumberedForBook.mockResolvedValue([]);

      await expect(service.suggestForBook(makeUser(), 2170)).resolves.toEqual({ bookId: 2170, memberships: [] });
    });

    it('answers not found for a book the asker cannot see', async () => {
      const { service, repo } = makeService();
      repo.findUnnumberedForBook.mockResolvedValue(null);

      await expect(service.suggestForBook(makeUser(), 9)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('skips content filters for a superuser', async () => {
      const { service, repo } = makeService();
      repo.findUnnumberedForBook.mockResolvedValue([]);

      await service.suggestForBook(makeUser({ isSuperuser: true }), 1);

      expect(repo.findUnnumberedForBook).toHaveBeenCalledWith({ bookId: 1, libraryIds: [14, 19], contentFilters: undefined });
    });
  });

  it('reads further pages, so books after a first page that stays unnumbered can still be reached', async () => {
    const { service, repo } = makeService();
    repo.findUnnumberedInSeries.mockResolvedValue({ total: 450, rows: [] });

    const result = await service.findUnnumbered(makeUser(), WOT.seriesId, 200);

    expect(repo.findUnnumberedInSeries).toHaveBeenCalledWith(expect.objectContaining({ seriesId: WOT.seriesId, limit: 200, offset: 200 }));
    expect(result).toMatchObject({ total: 450, offset: 200 });
  });

  it('lists the series books with no position and their suggestions', async () => {
    const { service, repo } = makeService();
    repo.findUnnumberedInSeries.mockResolvedValue({
      total: 2,
      rows: [
        { bookId: 2171, title: 'The Wheel of Time Book 10 - Crossroads of Twilight', folderPath: '/b/10 Crossroads of Twilight', ...WOT },
        { bookId: 2174, title: 'The Wheel of Time - A Fire Within the Ways', folderPath: '/b/14b A Fire Within the Ways', ...WOT },
      ],
    });

    const result = await service.findUnnumbered(makeUser(), WOT.seriesId);

    expect(result.total).toBe(2);
    expect(result.items.map((item) => [item.bookId, item.suggestions.map((s) => s.value)])).toEqual([
      [2171, ['10']],
      [2174, []],
    ]);
  });

  describe('setIndexes', () => {
    it('writes a position through the metadata save and keeps the other memberships as they are', async () => {
      const { service, repo, bookService, memberships } = makeService();
      repo.findStillUnnumbered.mockResolvedValue(new Set([2172]));
      memberships.findByBookId.mockResolvedValue([
        membership(7367, 'The Wheel of Time', null),
        { ...membership(50, 'Cosmere', '3'), displayOrder: 1 },
      ]);
      const user = makeUser();

      await expect(service.setIndexes(user, 7367, { items: [{ bookId: 2172, seriesIndex: '7' }] })).resolves.toEqual({
        updated: [2172],
        conflicts: [],
        locked: [],
        failed: [],
      });
      expect(bookService.updateMetadata).toHaveBeenCalledWith(
        2172,
        {
          seriesMemberships: [
            { seriesName: 'The Wheel of Time', seriesIndex: '7', unit: null, volumeIndex: null },
            { seriesName: 'Cosmere', seriesIndex: '3', unit: null, volumeIndex: null },
          ],
        },
        user,
        { seriesMembershipsFromCurrent: expect.any(Function) },
      );
    });

    it('checks the position is still empty inside the save itself, and reports a conflict when another save got there first', async () => {
      const { service, repo, bookService, memberships } = makeService();
      repo.findStillUnnumbered.mockResolvedValue(new Set([2172]));
      memberships.findByBookId.mockResolvedValue([membership(7367, 'The Wheel of Time', null), membership(50, 'Cosmere', null)]);
      bookService.updateMetadata.mockRejectedValueOnce(new ConflictException('series position already set'));

      const result = await service.setIndexes(makeUser(), 7367, { items: [{ bookId: 2172, seriesIndex: '7' }] });

      expect(result).toEqual({ updated: [], conflicts: [2172], locked: [], failed: [] });
      const fromCurrent = bookService.updateMetadata.mock.calls[0]![3].seriesMembershipsFromCurrent as (current: unknown[]) => unknown;
      expect(fromCurrent([membership(7367, 'The Wheel of Time', '6')])).toBeNull();
      expect(fromCurrent([membership(7367, 'The Wheel of Time', null), membership(50, 'Cosmere', '2')])).toEqual([
        { seriesName: 'The Wheel of Time', seriesIndex: '7', unit: null, volumeIndex: null },
        { seriesName: 'Cosmere', seriesIndex: '2', unit: null, volumeIndex: null },
      ]);
    });

    it('counts a position the save committed as written, even when work after the commit fails', async () => {
      const { service, repo, bookService, memberships } = makeService();
      repo.findStillUnnumbered.mockResolvedValue(new Set([2172]));
      memberships.findByBookId
        .mockResolvedValueOnce([membership(7367, 'The Wheel of Time', null)])
        .mockResolvedValueOnce([membership(7367, 'The Wheel of Time', '7')]);
      bookService.updateMetadata.mockRejectedValueOnce(new Error('score calculation failed'));

      await expect(service.setIndexes(makeUser(), 7367, { items: [{ bookId: 2172, seriesIndex: '7' }] })).resolves.toEqual({
        updated: [2172],
        conflicts: [],
        locked: [],
        failed: [],
      });
    });

    it('never overwrites a position, even one set after the list was read', async () => {
      const { service, repo, bookService, memberships } = makeService();
      repo.findStillUnnumbered.mockResolvedValue(new Set([2172]));
      memberships.findByBookId.mockResolvedValue([membership(7367, 'The Wheel of Time', '6')]);

      const result = await service.setIndexes(makeUser(), 7367, {
        items: [
          { bookId: 2172, seriesIndex: '7' },
          { bookId: 2173, seriesIndex: '14' },
        ],
      });

      expect(result).toEqual({ updated: [], conflicts: [2172, 2173], locked: [], failed: [] });
      expect(bookService.updateMetadata).not.toHaveBeenCalled();
    });

    it('leaves a book whose series fields are locked', async () => {
      const { service, repo, locks, bookService } = makeService();
      repo.findStillUnnumbered.mockResolvedValue(new Set([2172]));
      locks.getLockedFieldsMap.mockResolvedValue(new Map([[2172, ['seriesIndex']]]));

      await expect(service.setIndexes(makeUser(), 7367, { items: [{ bookId: 2172, seriesIndex: '7' }] })).resolves.toMatchObject({ locked: [2172] });
      expect(bookService.updateMetadata).not.toHaveBeenCalled();
    });

    it('reports a book that failed to save and goes on with the rest', async () => {
      const { service, repo, bookService, memberships } = makeService();
      repo.findStillUnnumbered.mockResolvedValue(new Set([1, 2]));
      memberships.findByBookId.mockResolvedValue([membership(7367, 'The Wheel of Time', null)]);
      bookService.updateMetadata.mockRejectedValueOnce(new Error('disk full')).mockResolvedValueOnce({});

      const result = await service.setIndexes(makeUser(), 7367, {
        items: [
          { bookId: 1, seriesIndex: '1' },
          { bookId: 2, seriesIndex: '2' },
          { bookId: 2, seriesIndex: '3' },
        ],
      });

      expect(result).toEqual({ updated: [2], conflicts: [], locked: [], failed: [1] });
      expect(bookService.updateMetadata).toHaveBeenCalledTimes(2);
    });
  });
});

describe('bookFolderName', () => {
  it('names the book folder, stepping past a disc folder', () => {
    expect(bookFolderName('/books/audiobook-downloads/10 Crossroads of Twilight')).toBe('10 Crossroads of Twilight');
    expect(bookFolderName('/books/Isaac Asimov - Foundation 01/CD 01')).toBe('Isaac Asimov - Foundation 01');
    expect(bookFolderName('')).toBeNull();
  });
});
