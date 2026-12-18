import { BadRequestException, NotFoundException } from '@nestjs/common';

import { SeriesReadingOrderService } from './series-reading-order.service';

const reader = { id: 7, isSuperuser: false, contentFilters: undefined } as never;

function setup(stored: { position: string; readAfter: string | null }[] = []) {
  const repo = {
    findMoves: vi.fn((_userId: number, seriesIds: number[]) => Promise.resolve(new Map(seriesIds.map((id) => [id, stored])))),
    saveMove: vi.fn().mockResolvedValue(undefined),
    clearMove: vi.fn().mockResolvedValue(undefined),
    findNextInReadingOrder: vi.fn().mockResolvedValue(new Map([[42, { bookId: 3, seriesIndex: '3', unit: null, volumeIndex: null, status: null }]])),
    findReadingLines: vi.fn().mockResolvedValue(
      new Map([
        [
          42,
          [
            { bookId: 1, seriesIndex: '1', unit: null, volumeIndex: null, status: 'read' },
            { bookId: 2, seriesIndex: '2', unit: null, volumeIndex: null, status: 'read' },
            { bookId: 3, seriesIndex: '3', unit: null, volumeIndex: null, status: null },
          ],
        ],
      ]),
    ),
  };
  const visibility = { visibleLibraryIds: vi.fn().mockResolvedValue([1]) };
  const service = new SeriesReadingOrderService(repo as never, visibility as never);
  return { service, repo, visibility };
}

describe('SeriesReadingOrderService.set', () => {
  it('moves a position after another for this reader only, in one spelling, and answers where they stand', async () => {
    const { service, repo } = setup();

    const state = await service.set(reader, 42, { position: '00', readAfter: '010' });

    expect(repo.saveMove).toHaveBeenCalledWith(7, 42, '0', '10');
    expect(state).toEqual({ moves: [], here: { bookId: 2, position: '2' }, next: { bookId: 3, position: '3' } });
  });

  it('moves a position to the start', async () => {
    const { service, repo } = setup();
    await service.set(reader, 42, { position: '5', readAfter: 'first' });
    expect(repo.saveMove).toHaveBeenCalledWith(7, 42, '5', null);
  });

  it('puts a position back in series order', async () => {
    const { service, repo } = setup([{ position: '0', readAfter: '10' }]);
    await service.set(reader, 42, { position: '0', readAfter: null });
    expect(repo.clearMove).toHaveBeenCalledWith(7, 42, '0');
    expect(repo.saveMove).not.toHaveBeenCalled();
  });

  it('refuses a move that would make a book wait on itself', async () => {
    const { service, repo } = setup([
      { position: '0', readAfter: '10' },
      { position: '0.5', readAfter: '0' },
    ]);
    await expect(service.set(reader, 42, { position: '10', readAfter: '0.5' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.set(reader, 42, { position: '3', readAfter: '3' })).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.saveMove).not.toHaveBeenCalled();
  });

  it('keeps one reader’s order small, while still letting them change a book already moved', async () => {
    const full = Array.from({ length: 200 }, (_, i) => ({ position: String(i + 1), readAfter: null }));
    const { service, repo } = setup(full);

    await expect(service.set(reader, 42, { position: '500', readAfter: 'first' })).rejects.toBeInstanceOf(BadRequestException);
    await service.set(reader, 42, { position: '7', readAfter: '1' });

    expect(repo.saveMove).toHaveBeenCalledTimes(1);
    expect(repo.saveMove).toHaveBeenCalledWith(7, 42, '7', '1');
  });

  it('reports only the moves that apply, so no card claims a book moved that a loop left in place', async () => {
    const { service } = setup([
      { position: '1', readAfter: '2' },
      { position: '2', readAfter: '1' },
      { position: '0', readAfter: '10' },
    ]);
    const state = await service.set(reader, 42, { position: '0', readAfter: '10' });
    expect(state.moves).toEqual([{ position: '0', readAfter: '10' }]);
  });

  it('answers not found for a series the reader cannot see, writing nothing', async () => {
    const { service, repo, visibility } = setup();
    visibility.visibleLibraryIds.mockRejectedValue(new NotFoundException('Series not found'));
    await expect(service.set(reader, 42, { position: '0', readAfter: '10' })).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.saveMove).not.toHaveBeenCalled();
    expect(repo.clearMove).not.toHaveBeenCalled();
  });
});

describe('SeriesReadingOrderService.movesFor', () => {
  it('reads only this reader’s moves, resolved for series order to apply', async () => {
    const { service, repo } = setup([{ position: '0', readAfter: '10' }]);

    const moves = await service.movesFor(7, [42]);

    expect(repo.findMoves).toHaveBeenCalledWith(7, [42]);
    expect(moves.get(42)).toEqual([{ position: '0', root: '10', ordinal: 1 }]);
  });
});
