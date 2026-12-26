import { Permission } from '@bookorbit/types';
import { BookConsolidationService } from './book-consolidation.service';

describe('BookConsolidationService.announceFinished', () => {
  it('tells Next Up, for each reader who finished the kept book, and nothing for a path that absorbed nothing', () => {
    const events = { notifyFinished: vi.fn() };
    const service = new BookConsolidationService({} as never, events as never, {} as never, {} as never);

    service.announceFinished(99, { finishedUserIds: [3, 4] });
    service.announceFinished(99, null);

    expect(events.notifyFinished.mock.calls).toEqual([
      [3, [99]],
      [4, [99]],
    ]);
  });
});

describe('BookConsolidationService.mayMerge', () => {
  const account = { id: 7, active: true, isSuperuser: false, permissions: [Permission.LibraryMergeBooks] };
  const mayMerge = (user: unknown, allEditable = true) => {
    const repository = { areAllEditable: vi.fn().mockResolvedValue(allEditable) };
    const users = { findByIdWithPermissions: vi.fn().mockResolvedValue(user) };
    const scope = { editableIds: vi.fn().mockResolvedValue([1]) };
    return new BookConsolidationService(repository as never, {} as never, users as never, scope as never).mayMerge(7, [1, 2]);
  };

  it('allows an account with the merge right that edits both books', async () => {
    expect(await mayMerge(account)).toBe(true);
  });

  it.each([
    ['no longer exists', null, true],
    ['is turned off', { ...account, active: false }, true],
    ['has no merge right', { ...account, permissions: [] }, true],
    ['cannot edit one of the books', account, false],
  ])('refuses an account that %s', async (_name, user, allEditable) => {
    expect(await mayMerge(user, allEditable)).toBe(false);
  });
});
