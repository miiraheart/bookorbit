import { NotificationType } from '@bookorbit/types';

import type { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import type { NotificationService } from '../notification/notification.service';
import type { UserBookStatusService } from '../user-book-status/user-book-status.service';
import type { GoodreadsReadSyncRepository, ReadSyncCandidate, ReadSyncOwnSource } from './goodreads-read-sync.repository';
import { GoodreadsReadSyncService } from './goodreads-read-sync.service';

const SET_ON = new Date('2026-11-29T10:00:00.000Z');

function candidate(bookId: number, change: Partial<ReadSyncCandidate> = {}): ReadSyncCandidate {
  return {
    bookId,
    itemId: bookId * 10,
    goodreadsId: `gr${bookId}`,
    title: `Book ${bookId}`,
    goodreadsTitle: `Book ${bookId} (Series #1)`,
    status: null,
    source: null,
    statusUpdatedAt: null,
    ...change,
  };
}

function setup(options: { source?: ReadSyncOwnSource | null; candidates?: ReadSyncCandidate[]; finished?: number[] } = {}) {
  const candidates = options.candidates ?? [
    candidate(1),
    candidate(2, { status: 'unread', source: 'auto', statusUpdatedAt: SET_ON }),
    candidate(3, { status: 'unread', source: 'manual', statusUpdatedAt: SET_ON }),
  ];
  const statusNow = new Map(
    candidates.map((entry) => [entry.bookId, entry.status ? { status: entry.status, source: entry.source ?? 'auto' } : null]),
  );
  const claimed = new Set<number>();
  const repo = {
    ownSource: vi.fn(() =>
      Promise.resolve(options.source === undefined ? { id: 5, readingStateMode: 'on', readSyncConfirmedAt: null } : options.source),
    ),
    setState: vi.fn(() => Promise.resolve()),
    candidates: vi.fn(() => Promise.resolve(candidates)),
    statusNow: vi.fn((_userId: number, bookId: number) => Promise.resolve(statusNow.get(bookId) ?? null)),
    latestReadFinished: vi.fn((_userId: number, bookId: number) => Promise.resolve((options.finished ?? []).includes(bookId))),
    claim: vi.fn((_userId: number, entry: ReadSyncCandidate) => {
      if (claimed.has(entry.bookId)) return Promise.resolve(null);
      claimed.add(entry.bookId);
      return Promise.resolve({ id: entry.bookId });
    }),
    release: vi.fn(() => Promise.resolve()),
    log: vi.fn(() => Promise.resolve([])),
  };
  const statuses = { updateManual: vi.fn(() => Promise.resolve({})) };
  const scope = { visibleIdsOrAllForUserId: vi.fn(() => Promise.resolve([4])) };
  const notifications = { notify: vi.fn(() => Promise.resolve()) };
  const service = new GoodreadsReadSyncService(
    repo as unknown as GoodreadsReadSyncRepository,
    statuses as unknown as UserBookStatusService,
    scope as unknown as LibraryScopeService,
    notifications as unknown as NotificationService,
  );
  return { service, repo, statuses, scope, notifications, statusNow };
}

describe('GoodreadsReadSyncService', () => {
  it('previews before any Confirm: the copies to mark, and apart, the ones set to unread by hand with their date', async () => {
    const { service, statuses, scope } = setup();
    const state = await service.state(7);
    expect(state.state).toBe('pending');
    expect(state.toMark.map((entry) => entry.bookId)).toEqual([1, 2]);
    expect(state.setByHand).toEqual([{ bookId: 3, title: 'Book 3', goodreadsTitle: 'Book 3 (Series #1)', setOn: SET_ON.toISOString() }]);
    expect(scope.visibleIdsOrAllForUserId).toHaveBeenCalledWith(7);
    expect(statuses.updateManual).not.toHaveBeenCalled();
  });

  it('marks on Confirm the copies to mark and only the ticked ones set by hand, read with no date, and turns the sync on', async () => {
    const { service, repo, statuses } = setup();
    const result = await service.confirm(7, []);
    expect(result.marked).toBe(2);
    expect(statuses.updateManual.mock.calls).toEqual([
      [7, 1, { status: 'read', finishedAt: null }],
      [7, 2, { status: 'read', finishedAt: null }],
    ]);
    expect(repo.claim.mock.calls.map((call) => [call[1].bookId, call[2], call[3]])).toEqual([
      [1, 'catch-up', null],
      [2, 'catch-up', 'unread'],
    ]);
    expect(repo.setState).toHaveBeenCalledWith(5, 'on', expect.any(Date));

    const ticked = setup();
    await ticked.service.confirm(7, [3]);
    expect(ticked.statuses.updateManual.mock.calls.map((call) => call[1])).toEqual([1, 2, 3]);
  });

  it('keeps the finish date of a read already finished, changing only the status', async () => {
    const { service, statuses } = setup({
      candidates: [candidate(3, { status: 'unread', source: 'manual', statusUpdatedAt: SET_ON })],
      finished: [3],
    });
    await service.confirm(7, [3]);
    expect(statuses.updateManual).toHaveBeenCalledWith(7, 3, { status: 'read' });
  });

  it('leaves a copy she changed after the preview, and never marks one twice', async () => {
    const { service, statuses, statusNow } = setup();
    statusNow.set(1, { status: 'reading', source: 'manual' });
    await service.confirm(7, []);
    expect(statuses.updateManual.mock.calls.map((call) => call[1])).toEqual([2]);
    await service.confirm(7, []);
    expect(statuses.updateManual).toHaveBeenCalledTimes(1);
  });

  it('gives a copy back to the next pass when its status write fails', async () => {
    const { service, repo, statuses } = setup({ candidates: [candidate(1)] });
    statuses.updateManual.mockRejectedValueOnce(new Error('db gone'));
    expect((await service.confirm(7, [])).marked).toBe(0);
    expect(repo.release).toHaveBeenCalledWith(1);
  });

  it('after a push, marks newly read books only once she confirmed and while on, never the ones set by hand, and tells her', async () => {
    const before = setup({ source: { id: 5, readingStateMode: 'on', readSyncConfirmedAt: null } });
    await before.service.afterOwnPush(7);
    expect(before.statuses.updateManual).not.toHaveBeenCalled();

    const off = setup({ source: { id: 5, readingStateMode: 'off', readSyncConfirmedAt: SET_ON } });
    await off.service.afterOwnPush(7);
    expect(off.statuses.updateManual).not.toHaveBeenCalled();

    const on = setup({ source: { id: 5, readingStateMode: 'on', readSyncConfirmedAt: SET_ON } });
    await on.service.afterOwnPush(7);
    expect(on.statuses.updateManual.mock.calls.map((call) => call[1])).toEqual([1, 2]);
    expect(on.repo.claim.mock.calls.every((call) => call[2] === 'sync')).toBe(true);
    expect(on.notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        type: NotificationType.GoodreadsReadSync,
        title: '2 books marked read from Goodreads',
        message: 'Book 1, Book 2',
        scope: { kind: 'user', userId: 7 },
        meta: { bookIds: [1, 2] },
      }),
    );
  });

  it('sends nothing when a push brings no newly read book, and never fails the push', async () => {
    const quiet = setup({ source: { id: 5, readingStateMode: 'on', readSyncConfirmedAt: SET_ON }, candidates: [] });
    await quiet.service.afterOwnPush(7);
    expect(quiet.notifications.notify).not.toHaveBeenCalled();

    const broken = setup({ source: { id: 5, readingStateMode: 'on', readSyncConfirmedAt: SET_ON } });
    broken.repo.candidates.mockRejectedValue(new Error('db gone'));
    await expect(broken.service.afterOwnPush(7)).resolves.toBeUndefined();
  });

  it('turns off until the next Confirm, and says so', async () => {
    const { service, repo } = setup({ source: { id: 5, readingStateMode: 'off', readSyncConfirmedAt: SET_ON } });
    expect((await service.turnOff(7)).state).toBe('off');
    expect(repo.setState).toHaveBeenCalledWith(5, 'off');
  });
});
