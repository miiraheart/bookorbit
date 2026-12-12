import { NOTIFICATION_CATEGORIES, NOTIFICATION_TYPE_META, NotificationType, isNotificationAllowed, resolveNotificationLevel } from '@bookorbit/types';

import { ReadBackfillService, readSyncMessage, shelfKey } from './read-backfill.service';

function shelfItem(goodreadsId: string, shelves = ['read']) {
  return { goodreadsId, isbn13: null, title: `Book ${goodreadsId}`, shelves, readAt: null, bookIds: [], source: 'me' };
}

function setup(
  options: {
    readSync?: boolean | null;
    seen?: string[];
    items?: ReturnType<typeof shelfItem>[];
    statuses?: [number, { status: string; source: string }][];
  } = {},
) {
  let settings = { stalledDays: 183, digestEnabled: true, digestDay: 0, digestHour: 9, readSync: options.readSync ?? null };
  let ledger = { seen: options.seen ?? [], changes: [] as unknown[] };
  const items = options.items ?? [shelfItem('a'), shelfItem('b', ['currently-reading'])];
  const goodreads = { findSnapshot: vi.fn(() => Promise.resolve({ items })) };
  const repository = {
    findBooks: vi.fn((ids: string[]) =>
      Promise.resolve(
        ids.flatMap((id) => [
          { bookId: id.charCodeAt(0) * 10, title: `Copy ${id}`, goodreadsId: id, isbn13: null },
          { bookId: id.charCodeAt(0) * 10 + 1, title: `Audio ${id}`, goodreadsId: id, isbn13: null },
        ]),
      ),
    ),
    statuses: vi.fn(() => Promise.resolve(new Map(options.statuses ?? []))),
  };
  const statuses = { updateManual: vi.fn(() => Promise.resolve()) };
  const settingsRepository = {
    get: vi.fn(() => Promise.resolve(settings)),
    save: vi.fn((_userId: number, next: typeof settings) => {
      settings = next;
      return Promise.resolve();
    }),
    readSyncLedger: vi.fn(() => Promise.resolve(ledger)),
    saveReadSyncLedger: vi.fn((_userId: number, next: typeof ledger) => {
      ledger = next;
      return Promise.resolve();
    }),
  };
  const notifications = { notify: vi.fn(() => Promise.resolve()) };
  const service = new ReadBackfillService(
    goodreads as never,
    repository as never,
    statuses as never,
    settingsRepository as never,
    notifications as never,
  );
  return { service, statuses, notifications, goodreads, items, ledger: () => ledger, settings: () => settings };
}

describe('Goodreads read catch-up and sync', () => {
  it('changes nothing when applied without her confirm', async () => {
    const { service, statuses, settings } = setup();
    await expect(service.run(7, false)).rejects.toThrow('Confirm');
    await service.run(7, true);
    expect(statuses.updateManual).not.toHaveBeenCalled();
    expect(settings().readSync).toBeNull();
  });

  it('applies the confirmed catch-up to every copy, remembers the shelf, and turns the sync on', async () => {
    const { service, statuses, ledger, settings } = setup();
    const report = await service.run(7, false, true);
    expect(report.changes.map((change) => [change.bookId, change.to])).toEqual([
      [970, 'read'],
      [971, 'read'],
      [980, 'reading'],
      [981, 'reading'],
    ]);
    expect(statuses.updateManual).toHaveBeenCalledTimes(4);
    expect(ledger().seen.sort()).toEqual(['gr:a', 'gr:b']);
    expect(settings().readSync).toBe(true);
  });

  it('marks the copies of a book newly on the shelf, once, and notifies naming the book and both statuses', async () => {
    const { service, statuses, notifications, items } = setup({ readSync: true, seen: ['gr:a', 'gr:b'] });
    items.push(shelfItem('c'));
    const changes = await service.syncNew(7);
    expect(changes.map((change) => change.bookId)).toEqual([990, 991]);
    expect(statuses.updateManual).toHaveBeenCalledWith(7, 990, { status: 'read' }, undefined);
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'goodreads_read_sync', title: '2 books marked from Goodreads', scope: { kind: 'user', userId: 7 } }),
    );
    expect(readSyncMessage([changes[0]!]).message).toBe('Copy c: was unread, now read (from Goodreads)');
    statuses.updateManual.mockClear();
    expect(await service.syncNew(7)).toEqual([]);
    expect(statuses.updateManual).not.toHaveBeenCalled();
  });

  it('leaves a status she set by hand', async () => {
    const { service, statuses } = setup({
      readSync: true,
      seen: [],
      items: [shelfItem('c')],
      statuses: [[990, { status: 'unread', source: 'manual' }]],
    });
    await service.syncNew(7);
    expect(statuses.updateManual.mock.calls.map((call) => call[1])).toEqual([991]);
  });

  it('does nothing while the sync is off, or before her first confirm', async () => {
    for (const readSync of [false, null]) {
      const { service, statuses, notifications } = setup({ readSync, items: [shelfItem('c')] });
      expect(await service.syncNew(7)).toEqual([]);
      expect(statuses.updateManual).not.toHaveBeenCalled();
      expect(notifications.notify).not.toHaveBeenCalled();
    }
  });

  it('has its own notification switch: muting silences the alert, the sync still marks', async () => {
    expect(NOTIFICATION_TYPE_META[NotificationType.GoodreadsReadSync].category).toBe('readSync');
    expect(NOTIFICATION_CATEGORIES.readSync).toEqual([NotificationType.GoodreadsReadSync]);
    expect(isNotificationAllowed(resolveNotificationLevel(undefined), NOTIFICATION_TYPE_META[NotificationType.GoodreadsReadSync].severity)).toBe(
      true,
    );
    expect(isNotificationAllowed(resolveNotificationLevel(false), NOTIFICATION_TYPE_META[NotificationType.GoodreadsReadSync].severity)).toBe(false);
    const { service, statuses } = setup({ readSync: true, items: [shelfItem('c')] });
    await service.syncNew(7);
    expect(statuses.updateManual).toHaveBeenCalledTimes(2);
  });

  it('knows a shelf item by its Goodreads id, else ISBN, else title', () => {
    expect(shelfKey({ goodreadsId: '1', isbn13: '978', title: 'X', shelves: [], readAt: null, bookIds: [] })).toBe('gr:1');
    expect(shelfKey({ goodreadsId: null, isbn13: '978', title: 'X', shelves: [], readAt: null, bookIds: [] })).toBe('isbn:978');
  });
});
