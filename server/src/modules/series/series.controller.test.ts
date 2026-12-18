import 'reflect-metadata';

import type { RequestUser } from '../../common/types/request-user';
import { SeriesController } from './series.controller';
import { EMPTY_CONTENT_FILTER_RULES } from '@bookorbit/types';

function makeUser(overrides?: Partial<RequestUser>): RequestUser {
  return {
    id: 11,
    username: 'series-reader',
    name: 'Series Reader',
    email: null,
    active: true,
    isSuperuser: false,
    isDefaultPassword: false,
    tokenVersion: 1,
    settings: {},
    avatarUrl: null,
    provisioningMethod: 'local',
    permissions: [],
    ...overrides,

    contentFilters: EMPTY_CONTENT_FILTER_RULES,
  };
}

function makeController() {
  const seriesService = {
    findAll: vi.fn(),
    findBooks: vi.fn(),
    findNextBook: vi.fn(),
  };

  const numbering = {
    suggestForBook: vi.fn(),
    findUnnumbered: vi.fn(),
    setIndexes: vi.fn(),
  };

  const controller = new SeriesController(seriesService as any, numbering as any);
  return { controller, seriesService, numbering };
}

describe('SeriesController', () => {
  it('passes series position suggestions, the unnumbered list and position writes to the numbering service', async () => {
    const { controller, numbering } = makeController();
    const user = makeUser();
    numbering.suggestForBook.mockResolvedValue({ bookId: 5, memberships: [] });
    numbering.findUnnumbered.mockResolvedValue({ seriesId: 9, items: [], total: 0 });
    numbering.setIndexes.mockResolvedValue({ updated: [5], conflicts: [], locked: [], failed: [] });

    await expect(controller.suggestIndexes(user, { bookId: 5 })).resolves.toEqual({ bookId: 5, memberships: [] });
    await expect(controller.findUnnumbered(user, 9, {})).resolves.toEqual({ seriesId: 9, items: [], total: 0 });
    await controller.findUnnumbered(user, 9, { offset: 200 });
    await expect(controller.setIndexes(user, 9, { items: [{ bookId: 5, seriesIndex: '2' }] })).resolves.toMatchObject({ updated: [5] });
    expect(numbering.suggestForBook).toHaveBeenCalledWith(user, 5);
    expect(numbering.findUnnumbered).toHaveBeenNthCalledWith(1, user, 9, 0);
    expect(numbering.findUnnumbered).toHaveBeenNthCalledWith(2, user, 9, 200);
    expect(numbering.setIndexes).toHaveBeenCalledWith(user, 9, { items: [{ bookId: 5, seriesIndex: '2' }] });
  });

  it('findAll delegates to service', async () => {
    const { controller, seriesService } = makeController();
    const user = makeUser();
    const dto = { page: 0, size: 50 };
    const expected = { items: [], total: 0, page: 0, size: 50 };
    seriesService.findAll.mockResolvedValue(expected);

    const result = await controller.findAll(user, dto as any);

    expect(seriesService.findAll).toHaveBeenCalledWith(user, dto);
    expect(result).toBe(expected);
  });

  it('findBooks delegates to service with numeric series id', async () => {
    const { controller, seriesService } = makeController();
    const user = makeUser();
    const dto = { page: 0, size: 50 };
    const expected = {
      items: [],
      total: 0,
      page: 0,
      size: 50,
      seriesInfo: { id: 42, name: 'Harry Potter', bookCount: 0, readCount: 0, authors: [], possibleGaps: [] },
    };
    seriesService.findBooks.mockResolvedValue(expected);

    const result = await controller.findBooks(user, 42, dto as any);

    expect(seriesService.findBooks).toHaveBeenCalledWith(user, 42, dto);
    expect(result).toBe(expected);
  });
  it('findNextBook delegates to service with numeric series and book ids', async () => {
    const { controller, seriesService } = makeController();
    const user = makeUser();
    const dto = { formatGroup: 'cbx' as const };
    const expected = { next: { bookId: 91, fileId: 501, format: 'cbz', title: 'Issue 10', seriesIndex: '10' } };
    seriesService.findNextBook.mockResolvedValue(expected);

    const result = await controller.findNextBook(user, 42, 90, dto);

    expect(seriesService.findNextBook).toHaveBeenCalledWith(user, 42, 90, dto);
    expect(result).toBe(expected);
  });
});
