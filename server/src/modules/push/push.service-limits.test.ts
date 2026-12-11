import { Logger } from '@nestjs/common';
import * as webPush from 'web-push';

import type { PushTarget } from './push.repository';
import { PUSH_FAILURE_PRUNE_POLICY, PUSH_MAX_WAITING_SENDS, PUSH_SEND_CONCURRENCY, PushService } from './push.service';

vi.mock('web-push', () => ({ sendNotification: vi.fn(), generateVAPIDKeys: vi.fn() }));

const sendNotification = vi.mocked(webPush.sendNotification);
const message = { title: 'Ready', body: 'Dune', url: '/book/1', tag: 'notification-1' };
const TEST_USER = 9;

function target(subscriptionId: number, userId: number): PushTarget {
  return {
    subscriptionId,
    userId,
    endpoint: `https://fcm.googleapis.com/fcm/send/secret-token-${subscriptionId}`,
    p256dh: `p256dh-secret-${subscriptionId}`,
    auth: `auth-secret-${subscriptionId}`,
  };
}

const tick = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};

describe('PushService queue limits', () => {
  let repo: Record<string, ReturnType<typeof vi.fn>>;
  let service: PushService;
  let warnings: string[];
  let infos: string[];
  let sentTo: number[];
  let releases: Array<() => void>;

  function targetsFor(userId: number, count: number) {
    return Array.from({ length: count }, (_, i) => target(userId * 1000 + i, userId));
  }

  beforeEach(() => {
    vi.clearAllMocks();
    repo = {
      findVapidKeys: vi.fn().mockResolvedValue({ id: 1, publicKey: 'BPublicKey', privateKey: 'private-secret', createdAt: new Date() }),
      findTargets: vi.fn(),
      recordOutcomes: vi.fn().mockResolvedValue({ pruned: 0 }),
    };
    service = new PushService(repo as never, { appUrl: 'https://books.example.org' } as never);
    warnings = [];
    infos = [];
    vi.spyOn(Logger.prototype, 'log').mockImplementation((msg: unknown) => {
      infos.push(String(msg));
    });
    vi.spyOn(Logger.prototype, 'warn').mockImplementation((msg: unknown) => {
      warnings.push(String(msg));
    });
    sentTo = [];
    releases = [];
    sendNotification.mockImplementation((sub) => {
      sentTo.push(Number(sub.endpoint.split('-').pop()));
      return new Promise((resolve) => releases.push(() => resolve({ statusCode: 201, body: '', headers: {} })));
    });
  });

  async function drain() {
    while (releases.length > 0) {
      releases.shift()!();
      await tick();
    }
  }

  it('drops the oldest waiting background sends past the cap, without counting them as failures', async () => {
    const extra = 5;
    const targets = targetsFor(1, PUSH_SEND_CONCURRENCY + PUSH_MAX_WAITING_SENDS + extra);
    repo.findTargets.mockResolvedValue(targets);

    const pending = service.sendToUsers([{ userId: 1, message }]);
    await tick();
    await drain();
    const result = await pending;

    const dropped = targets.slice(PUSH_SEND_CONCURRENCY, PUSH_SEND_CONCURRENCY + extra).map((t) => t.subscriptionId);
    expect(PUSH_MAX_WAITING_SENDS).toBe(500);
    expect(result).toEqual({ devices: targets.length, sent: targets.length - extra, failed: 0, expired: 0 });
    expect(sentTo).toHaveLength(targets.length - extra);
    expect(sentTo).not.toContain(dropped[0]);
    const recorded = repo.recordOutcomes.mock.calls[0]![0];
    expect(recorded.failed).toEqual([]);
    expect(recorded.succeeded).toHaveLength(targets.length - extra);
    expect(recorded.succeeded.filter((id: number) => dropped.includes(id))).toEqual([]);
    expect(warnings).toEqual([expect.stringContaining(`dropped=${extra}`)]);
    expect(warnings[0]).not.toMatch(/secret|fcm\.googleapis/);
  });

  it('serves a test push before a full backlog and never drops it', async () => {
    const backlog = targetsFor(1, PUSH_SEND_CONCURRENCY + PUSH_MAX_WAITING_SENDS);
    repo.findTargets
      .mockResolvedValueOnce(backlog)
      .mockResolvedValueOnce([target(5, TEST_USER)])
      .mockResolvedValueOnce(backlog);

    const background = service.sendToUsers([{ userId: 1, message }]);
    await tick();
    const test = service.sendTest(TEST_USER, {});
    await tick();
    const more = service.sendToUsers([{ userId: 1, message }]);
    await tick();

    releases.shift()!();
    await tick();
    expect(sentTo[PUSH_SEND_CONCURRENCY]).toBe(5);

    await drain();
    expect(await test).toEqual({ devices: 1, sent: 1, failed: 0, expired: 0 });
    await Promise.all([background, more]);
  });

  it('asks the repository to prune devices after 10 failures and a quiet week, and logs the count', async () => {
    repo.findTargets.mockResolvedValue([target(1, 1), target(2, 1)]);
    repo.recordOutcomes.mockResolvedValue({ pruned: 1 });
    sendNotification.mockRejectedValue(Object.assign(new Error('Received unexpected response code'), { name: 'WebPushError', statusCode: 500 }));

    const result = await service.sendToUsers([{ userId: 1, message }]);

    expect(PUSH_FAILURE_PRUNE_POLICY).toEqual({ minFailures: 10, quietDays: 7 });
    expect(result).toEqual({ devices: 2, sent: 0, failed: 2, expired: 0 });
    expect(repo.recordOutcomes).toHaveBeenCalledWith({ succeeded: [], failed: [1, 2], expired: [] }, PUSH_FAILURE_PRUNE_POLICY);
    expect(infos.find((line) => line.includes('[push.deliver] [end]'))).toContain('pruned=1');
  });
});
