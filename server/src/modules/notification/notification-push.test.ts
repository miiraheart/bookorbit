import { NotificationType } from '@bookorbit/types';
import type { NewNotification } from '../../db/schema';

import type { NotifyPayload } from './notification.service';
import { NotificationService } from './notification.service';

function persistedFrom(rows: NewNotification[], count = 1) {
  return rows.map((row, index) => ({
    id: 100 + index,
    userId: row.userId,
    type: row.type,
    title: row.title,
    message: row.message ?? null,
    actionUrl: row.actionUrl ?? null,
    meta: null,
    read: false,
    count,
    createdAt: new Date('2026-12-01'),
    updatedAt: new Date('2026-12-01'),
  }));
}

describe('NotificationService push hook', () => {
  let repo: { findUserSettings: ReturnType<typeof vi.fn>; insertOrCollapse: ReturnType<typeof vi.fn> };
  let push: { sendToUsers: ReturnType<typeof vi.fn> };
  let service: NotificationService;

  beforeEach(() => {
    repo = {
      findUserSettings: vi.fn().mockResolvedValue(new Map()),
      insertOrCollapse: vi.fn((rows: NewNotification[]) => Promise.resolve(persistedFrom(rows))),
    };
    const gateway = { emitNew: vi.fn(), emitUpdated: vi.fn() };
    push = { sendToUsers: vi.fn().mockResolvedValue({ devices: 0, sent: 0, failed: 0, expired: 0 }) };
    service = new NotificationService(repo as never, gateway as never, push as never);
  });

  function payload(type: NotificationType, userIds: number[], overrides: Partial<NotifyPayload> = {}): NotifyPayload {
    return { type, title: 'Your book is here', message: 'Dune is ready', actionUrl: '/book/7', scope: { kind: 'users', userIds }, ...overrides };
  }

  it('pushes a default-on type with title, body, same-origin url and a per-notification tag', async () => {
    await service.notify(payload(NotificationType.BookRequestAvailable, [1]));

    expect(push.sendToUsers).toHaveBeenCalledWith([
      { userId: 1, message: { title: 'Your book is here', body: 'Dune is ready', url: '/book/7', tag: 'notification-100' } },
    ]);
  });

  it('does not push a noisy default-off type', async () => {
    await service.notify(payload(NotificationType.ScanCompleted, [1]));

    expect(repo.insertOrCollapse).toHaveBeenCalled();
    expect(push.sendToUsers).not.toHaveBeenCalled();
  });

  it('respects the level filter: a user who turned the category off gets neither the row nor a push', async () => {
    repo.findUserSettings.mockResolvedValue(
      new Map<number, Record<string, unknown>>([
        [1, { notificationPreferences: { bookRequests: 'off' } }],
        [2, { notificationPreferences: { bookRequests: 'problems' } }],
        [3, {}],
      ]),
    );

    await service.notify(payload(NotificationType.BookRequestAvailable, [1, 2, 3]));

    const pushedUsers = push.sendToUsers.mock.calls[0]![0].map((m: { userId: number }) => m.userId);
    expect(pushedUsers).toEqual([3]);
  });

  it('skips users whose category push switch is off and pushes when a user turned a quiet category on', async () => {
    repo.findUserSettings.mockResolvedValue(
      new Map<number, Record<string, unknown>>([
        [1, { notificationPushPreferences: { bookRequests: false } }],
        [2, { notificationPushPreferences: { scanning: true } }],
      ]),
    );

    await service.notify(payload(NotificationType.BookRequestFailed, [1, 2]));
    await service.notify(payload(NotificationType.ScanCompleted, [1, 2]));

    expect(push.sendToUsers).toHaveBeenCalledTimes(2);
    expect(push.sendToUsers.mock.calls[0]![0].map((m: { userId: number }) => m.userId)).toEqual([2]);
    expect(push.sendToUsers.mock.calls[1]![0].map((m: { userId: number }) => m.userId)).toEqual([2]);
  });

  it('turns an off-site or missing action url into the app root', async () => {
    await service.notify(payload(NotificationType.BookRequestNeedsReview, [1], { actionUrl: 'https://evil.example/x' }));
    await service.notify(payload(NotificationType.BookRequestNeedsReview, [1], { actionUrl: undefined }));

    expect(push.sendToUsers.mock.calls[0]![0][0].message.url).toBe('/');
    expect(push.sendToUsers.mock.calls[1]![0][0].message.url).toBe('/');
  });

  it('pushes a collapsed row again under the same tag', async () => {
    repo.insertOrCollapse.mockResolvedValueOnce(
      persistedFrom(
        [{ userId: 1, type: NotificationType.ScanCompleted, title: 'Your book is here', message: 'Dune is ready', actionUrl: '/book/7' }],
        3,
      ),
    );
    repo.findUserSettings.mockResolvedValue(new Map([[1, { notificationPushPreferences: { scanning: true } }]]));

    await service.notify(payload(NotificationType.ScanCompleted, [1]));

    expect(push.sendToUsers.mock.calls[0]![0][0].message.tag).toBe('notification-100');
  });

  it('does not wait for push delivery and never fails the caller when it rejects', async () => {
    push.sendToUsers.mockReturnValue(new Promise(() => undefined));
    await expect(service.notify(payload(NotificationType.BookRequestAvailable, [1]))).resolves.toBeUndefined();

    push.sendToUsers.mockRejectedValue(new Error('push service down'));
    await expect(service.notify(payload(NotificationType.BookRequestAvailable, [1]))).resolves.toBeUndefined();
    await new Promise((resolve) => setImmediate(resolve));
  });
});
