import { BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common';
import * as webPush from 'web-push';

import type { PushTarget } from './push.repository';
import { MAX_PUSH_SUBSCRIPTIONS_PER_USER, PUSH_FAILURE_PRUNE_POLICY, PUSH_SEND_CONCURRENCY, PUSH_TTL_SECONDS, PushService } from './push.service';

vi.mock('web-push', () => ({ sendNotification: vi.fn(), generateVAPIDKeys: vi.fn() }));

const sendNotification = vi.mocked(webPush.sendNotification);
const generateVAPIDKeys = vi.mocked(webPush.generateVAPIDKeys);

const KEYS = { id: 1, publicKey: 'BPublicKey', privateKey: 'private-secret', createdAt: new Date() };
const message = { title: 'Ready', body: 'Dune', url: '/book/1', tag: 'notification-1' };

function target(subscriptionId: number, userId = 1): PushTarget {
  return {
    subscriptionId,
    userId,
    endpoint: `https://fcm.googleapis.com/fcm/send/secret-token-${subscriptionId}`,
    p256dh: `p256dh-secret-${subscriptionId}`,
    auth: `auth-secret-${subscriptionId}`,
  };
}

function pushError(statusCode: number) {
  return Object.assign(new Error('Received unexpected response code'), {
    name: 'WebPushError',
    statusCode,
    endpoint: 'https://fcm.googleapis.com/fcm/send/secret-token-x',
  });
}

describe('PushService', () => {
  let repo: {
    findVapidKeys: ReturnType<typeof vi.fn>;
    insertVapidKeysIfAbsent: ReturnType<typeof vi.fn>;
    upsertSubscription: ReturnType<typeof vi.fn>;
    pruneUserSubscriptions: ReturnType<typeof vi.fn>;
    deleteSubscription: ReturnType<typeof vi.fn>;
    findTargets: ReturnType<typeof vi.fn>;
    recordOutcomes: ReturnType<typeof vi.fn>;
  };
  let service: PushService;
  let logs: string[];

  beforeEach(() => {
    vi.clearAllMocks();
    repo = {
      findVapidKeys: vi.fn().mockResolvedValue(KEYS),
      insertVapidKeysIfAbsent: vi.fn(),
      upsertSubscription: vi.fn().mockResolvedValue(undefined),
      pruneUserSubscriptions: vi.fn().mockResolvedValue(0),
      deleteSubscription: vi.fn().mockResolvedValue(true),
      findTargets: vi.fn().mockResolvedValue([]),
      recordOutcomes: vi.fn().mockResolvedValue({ pruned: 0 }),
    };
    sendNotification.mockResolvedValue({ statusCode: 201, body: '', headers: {} });
    service = new PushService(repo as never, { appUrl: 'https://books.example.org' } as never);
    logs = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((msg: unknown) => {
        logs.push(String(msg));
      });
    }
  });

  describe('subscriptions', () => {
    const input = { endpoint: 'https://web.push.apple.com/QGx0abc', keys: { p256dh: 'BKey', auth: 'authKey' } };

    it('rejects an endpoint outside the push service allowlist without storing it', async () => {
      await expect(service.subscribe(1, { ...input, endpoint: 'https://evil.example/x' }, null)).rejects.toThrow(BadRequestException);
      expect(repo.upsertSubscription).not.toHaveBeenCalled();
    });

    it('upserts the subscription and keeps at most 20 per user', async () => {
      await service.subscribe(7, input, 'Mozilla/5.0 '.repeat(100));

      expect(repo.upsertSubscription).toHaveBeenCalledWith(7, {
        endpoint: input.endpoint,
        p256dh: 'BKey',
        auth: 'authKey',
        userAgent: expect.any(String),
      });
      expect(repo.upsertSubscription.mock.calls[0]![1].userAgent).toHaveLength(512);
      expect(repo.pruneUserSubscriptions).toHaveBeenCalledWith(7, MAX_PUSH_SUBSCRIPTIONS_PER_USER);
      expect(MAX_PUSH_SUBSCRIPTIONS_PER_USER).toBe(20);
    });

    it('deletes by endpoint only within the caller', async () => {
      await service.unsubscribe(7, input.endpoint);
      expect(repo.deleteSubscription).toHaveBeenCalledWith(7, input.endpoint);
    });
  });

  describe('VAPID keys', () => {
    it('generates and stores a key pair once on first use, then serves it from memory', async () => {
      repo.findVapidKeys.mockResolvedValueOnce(null);
      generateVAPIDKeys.mockReturnValue({ publicKey: 'BNew', privateKey: 'new-private' });
      repo.insertVapidKeysIfAbsent.mockResolvedValue({ ...KEYS, publicKey: 'BNew', privateKey: 'new-private' });

      const [a, b] = await Promise.all([service.getPublicKey(), service.getPublicKey()]);

      expect(a).toBe('BNew');
      expect(b).toBe('BNew');
      expect(generateVAPIDKeys).toHaveBeenCalledTimes(1);
      expect(repo.insertVapidKeysIfAbsent).toHaveBeenCalledWith('BNew', 'new-private');
      expect(logs.join('\n')).not.toContain('new-private');
    });

    it('uses the stored pair when another instance won the insert race', async () => {
      repo.findVapidKeys.mockResolvedValueOnce(null);
      generateVAPIDKeys.mockReturnValue({ publicKey: 'BLoser', privateKey: 'loser-private' });
      repo.insertVapidKeysIfAbsent.mockResolvedValue(KEYS);

      expect(await service.getPublicKey()).toBe('BPublicKey');
    });
  });

  describe('sendToUsers', () => {
    it('sends the JSON payload with a 24 h TTL and the stored VAPID keys', async () => {
      repo.findTargets.mockResolvedValue([target(1)]);

      const result = await service.sendToUsers([{ userId: 1, message }]);

      expect(result).toEqual({ devices: 1, sent: 1, failed: 0, expired: 0 });
      expect(sendNotification).toHaveBeenCalledWith(
        { endpoint: target(1).endpoint, keys: { p256dh: 'p256dh-secret-1', auth: 'auth-secret-1' } },
        JSON.stringify(message),
        expect.objectContaining({
          TTL: PUSH_TTL_SECONDS,
          vapidDetails: { subject: 'https://books.example.org', publicKey: 'BPublicKey', privateKey: 'private-secret' },
        }),
      );
      expect(PUSH_TTL_SECONDS).toBe(86_400);
      expect(repo.recordOutcomes).toHaveBeenCalledWith({ succeeded: [1], failed: [], expired: [] }, PUSH_FAILURE_PRUNE_POLICY);
    });

    it('uses the explicit VAPID subject setting when present', async () => {
      service = new PushService(repo as never, { appUrl: 'https://books.example.org', pushVapidSubject: 'https://push.example.net' } as never);
      repo.findTargets.mockResolvedValue([target(1)]);

      await service.sendToUsers([{ userId: 1, message }]);

      expect(sendNotification.mock.calls[0]![2]!.vapidDetails!.subject).toBe('https://push.example.net');
    });

    it('disables sending with one warning when the app url is not https, instead of inventing a domain', async () => {
      service = new PushService(repo as never, { appUrl: 'http://localhost:6263' } as never);
      repo.findTargets.mockResolvedValue([target(1)]);

      const result = await service.sendToUsers([{ userId: 1, message }]);

      expect(service.sendingEnabled).toBe(false);
      expect(result).toEqual({ devices: 0, sent: 0, failed: 0, expired: 0 });
      expect(sendNotification).not.toHaveBeenCalled();
      expect(repo.findTargets).not.toHaveBeenCalled();
      expect(logs.filter((line) => line.includes('push sending disabled'))).toHaveLength(1);
      expect(logs.join('\n')).not.toContain('bookorbit.app');
    });

    it('disables sending when the subject setting is an email address, without logging it', async () => {
      service = new PushService(repo as never, { appUrl: 'https://books.example.org', pushVapidSubject: 'mailto:someone@example.org' } as never);
      repo.findTargets.mockResolvedValue([target(1)]);

      await service.sendToUsers([{ userId: 1, message }]);

      expect(service.sendingEnabled).toBe(false);
      expect(sendNotification).not.toHaveBeenCalled();
      expect(logs.join('\n')).toContain('PUSH_VAPID_SUBJECT looks like an email address');
      expect(logs.join('\n')).not.toContain('someone@example.org');
    });

    it('deletes subscriptions the push service reports gone (404/410) and counts other failures', async () => {
      repo.findTargets.mockResolvedValue([target(1), target(2), target(3), target(4)]);
      sendNotification
        .mockResolvedValueOnce({ statusCode: 201, body: '', headers: {} })
        .mockRejectedValueOnce(pushError(410))
        .mockRejectedValueOnce(pushError(404))
        .mockRejectedValueOnce(pushError(500));

      const result = await service.sendToUsers([{ userId: 1, message }]);

      expect(result).toEqual({ devices: 4, sent: 1, failed: 1, expired: 2 });
      expect(repo.recordOutcomes).toHaveBeenCalledWith({ succeeded: [1], failed: [4], expired: [2, 3] }, PUSH_FAILURE_PRUNE_POLICY);
    });

    it('sends each user only their own message', async () => {
      repo.findTargets.mockResolvedValue([target(1, 1), target(2, 2), target(3, 2)]);

      await service.sendToUsers([
        { userId: 1, message: { ...message, title: 'for one' } },
        { userId: 2, message: { ...message, title: 'for two' } },
      ]);

      const sent = sendNotification.mock.calls.map(([sub, body]) => [sub.endpoint.slice(-1), JSON.parse(body as string).title]);
      expect(sent).toEqual([
        ['1', 'for one'],
        ['2', 'for two'],
        ['3', 'for two'],
      ]);
      expect(repo.findTargets).toHaveBeenCalledWith([1, 2]);
    });

    it('keeps at most 8 sends in flight across concurrent dispatches', async () => {
      const targetsOf = (userId: number) => Array.from({ length: 12 }, (_, i) => target(userId * 100 + i, userId));
      repo.findTargets.mockResolvedValueOnce(targetsOf(1)).mockResolvedValueOnce(targetsOf(2));
      let inFlight = 0;
      let peak = 0;
      const releases: Array<() => void> = [];
      sendNotification.mockImplementation(() => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        return new Promise((resolve) =>
          releases.push(() => {
            inFlight--;
            resolve({ statusCode: 201, body: '', headers: {} });
          }),
        );
      });

      const first = service.sendToUsers([{ userId: 1, message }]);
      const second = service.sendToUsers([{ userId: 2, message }]);
      for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
      expect(inFlight).toBe(PUSH_SEND_CONCURRENCY);

      while (releases.length > 0) {
        releases.shift()!();
        for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
      }
      const results = await Promise.all([first, second]);

      expect(peak).toBe(8);
      expect(results.map((r) => r.sent)).toEqual([12, 12]);
    });

    it('never throws when the database fails, and reports nothing sent', async () => {
      repo.findTargets.mockRejectedValue(new Error('connection lost'));

      await expect(service.sendToUsers([{ userId: 1, message }])).resolves.toEqual({ devices: 0, sent: 0, failed: 0, expired: 0 });
    });

    it('does nothing for users without devices', async () => {
      const result = await service.sendToUsers([{ userId: 1, message }]);

      expect(result.devices).toBe(0);
      expect(sendNotification).not.toHaveBeenCalled();
      expect(repo.findVapidKeys).not.toHaveBeenCalled();
    });

    it('never logs endpoint paths, subscription keys or the private key', async () => {
      repo.findTargets.mockResolvedValue([target(1), target(2)]);
      sendNotification.mockRejectedValueOnce(pushError(500)).mockRejectedValueOnce(Object.assign(new Error('socket hang up'), { name: 'Error' }));

      await service.sendToUsers([{ userId: 1, message }]);

      const all = logs.join('\n');
      expect(all).toContain('host=fcm.googleapis.com');
      expect(all).not.toMatch(/secret-token|p256dh-secret|auth-secret|private-secret/);
    });
  });

  describe('sendTest', () => {
    it('answers 503 when sending is disabled', async () => {
      service = new PushService(repo as never, { appUrl: 'http://192.168.1.20:3000' } as never);

      await expect(service.sendTest(9, {})).rejects.toThrow(ServiceUnavailableException);
      expect(sendNotification).not.toHaveBeenCalled();
    });

    it("pushes only to the caller's devices with the given text", async () => {
      repo.findTargets.mockResolvedValue([target(5, 9)]);

      const result = await service.sendTest(9, { title: 'Essai', body: 'Ça marche' });

      expect(repo.findTargets).toHaveBeenCalledWith([9]);
      expect(result).toEqual({ devices: 1, sent: 1, failed: 0, expired: 0 });
      expect(JSON.parse(sendNotification.mock.calls[0]![1] as string)).toEqual({ title: 'Essai', body: 'Ça marche', url: '/', tag: 'push-test' });
    });

    it('uses default English text when none is given', async () => {
      repo.findTargets.mockResolvedValue([target(5, 9)]);

      await service.sendTest(9, {});

      expect(JSON.parse(sendNotification.mock.calls[0]![1] as string)).toMatchObject({
        title: 'BookOrbit',
        body: 'Push notifications work on this device.',
      });
    });
  });
});
