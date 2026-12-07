import { BookConsolidationService } from './book-consolidation.service';

describe('BookConsolidationService.announceFinished', () => {
  it('tells Next Up, for each reader who finished the kept book, and nothing for a path that absorbed nothing', () => {
    const events = { notifyFinished: vi.fn() };
    const service = new BookConsolidationService({} as never, events as never);

    service.announceFinished(99, { finishedUserIds: [3, 4] });
    service.announceFinished(99, null);

    expect(events.notifyFinished.mock.calls).toEqual([
      [3, [99]],
      [4, [99]],
    ]);
  });
});
