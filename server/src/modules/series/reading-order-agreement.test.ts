import { SeriesReadingOrderService } from './series-reading-order.service';
import { SeriesVisibilityService } from './series-visibility.service';
import { SeriesService } from './series.service';

/**
 * The series list's next book and the page's "Next" come from the same query with the same moves, and
 * "You are here" sits before it. One fixture with a read gap (2 skipped), a book read on one copy and
 * not the other (3), and New Spring (0) moved after book 4.
 */
const LINE = [
  { bookId: 1, title: 'The Eye of the World', seriesIndex: '1', unit: null, volumeIndex: null, status: 'read' },
  { bookId: 2, title: 'The Great Hunt', seriesIndex: '2', unit: null, volumeIndex: null, status: null },
  { bookId: 3, title: 'The Dragon Reborn', seriesIndex: '3', unit: null, volumeIndex: null, status: 'read' },
  { bookId: 33, title: 'The Dragon Reborn', seriesIndex: '3', unit: null, volumeIndex: null, status: null },
  { bookId: 4, title: 'The Shadow Rising', seriesIndex: '4', unit: null, volumeIndex: null, status: null },
  { bookId: 0, title: 'New Spring', seriesIndex: '0', unit: null, volumeIndex: null, status: null },
];

function setup() {
  const reader = { id: 7, isSuperuser: false, permissions: [], contentFilters: undefined } as never;
  const orderRepo = {
    findMoves: vi.fn().mockResolvedValue(new Map([[42, [{ position: '0', readAfter: '4' }]]])),
    findReadingLines: vi.fn().mockResolvedValue(new Map([[42, LINE]])),
    findNextInReadingOrder: vi.fn().mockResolvedValue(new Map([[42, LINE[1]]])),
  };
  const seriesRepo = {
    hasVisibleBooks: vi.fn().mockResolvedValue(true),
    findDetail: vi
      .fn()
      .mockResolvedValue({ id: 42, name: 'The Wheel of Time', bookCount: 6, readCount: 2, authors: [], indices: ['0', '1', '2', '3', '3', '4'] }),
    findBookIds: vi.fn().mockResolvedValue({ bookIds: [], total: 0 }),
    findPage: vi.fn().mockResolvedValue({
      items: [
        {
          id: 42,
          name: 'The Wheel of Time',
          bookCount: 6,
          readCount: 2,
          readingCount: 0,
          expectedBookCount: null,
          authors: [],
          coverBookIds: [],
          lastAddedAt: null,
          members: LINE.map(({ bookId, title, seriesIndex, status }) => ({ bookId, title, seriesIndex, status, unit: null, volumeIndex: null })),
          membersTruncated: false,
          libraryNames: [],
        },
      ],
      total: 1,
      facets: { all: 1, notStarted: 0, inProgress: 0, complete: 0, hasGaps: 0 },
      page: 0,
      size: 50,
    }),
  };
  const libraries = { findAccessibleLibraryIds: vi.fn().mockResolvedValue([1]) };
  const visibility = new SeriesVisibilityService(seriesRepo as never, libraries as never);
  const readingOrder = new SeriesReadingOrderService(orderRepo as never, visibility);
  const service = new SeriesService(
    seriesRepo as never,
    { findCardsByBookIds: vi.fn() } as never,
    libraries as never,
    { enrichCardFaces: vi.fn() } as never,
    visibility,
    readingOrder,
  );
  return { service, reader, orderRepo };
}

describe('reading order agreement', () => {
  it('names the same next book on the series list and on the series page', async () => {
    const { service, reader, orderRepo } = setup();

    const list = await service.findAll(reader, {});
    const page = await service.findBooks(reader, 42, { sort: 'readingOrder' });

    expect(list.items[0]!.nextBookId).toBe(2);
    expect(page.seriesInfo.readingOrder?.next).toEqual({ bookId: 2, position: '2' });
    expect(page.seriesInfo.readingOrder?.here).toEqual({ bookId: 1, position: '1' });
    // Both read the one query, with the same moves.
    expect(orderRepo.findNextInReadingOrder).toHaveBeenCalledTimes(2);
    const [listCall, pageCall] = orderRepo.findNextInReadingOrder.mock.calls.map(([params]) => params as { moves: unknown });
    expect(listCall!.moves).toEqual(pageCall!.moves);
  });
});
