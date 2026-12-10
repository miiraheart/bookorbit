import { BadRequestException, Inject, Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import * as webPush from 'web-push';
import type { PushDeliveryResult, PushMessage, SavePushSubscriptionRequest } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { appConfig } from '../../config/config';
import { ConcurrencyGate } from './lib/concurrency-gate';
import { buildPushMessage, isAllowedPushEndpoint, pushEndpointHost } from './lib/push-message';
import { PushRepository, type PushTarget } from './push.repository';

export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 20;
export const PUSH_SEND_CONCURRENCY = 8;
export const PUSH_TTL_SECONDS = 24 * 60 * 60;
const PUSH_SEND_TIMEOUT_MS = 10_000;
const FALLBACK_VAPID_SUBJECT = 'https://bookorbit.app';
const TEST_TITLE = 'BookOrbit';
const TEST_BODY = 'Push notifications work on this device.';

export interface UserPushMessage {
  userId: number;
  message: PushMessage;
}

interface VapidKeyPair {
  publicKey: string;
  privateKey: string;
}

type SendOutcome = 'sent' | 'failed' | 'expired';

function statusCodeOf(err: unknown): number | null {
  const statusCode = (err as { statusCode?: unknown } | null)?.statusCode;
  return typeof statusCode === 'number' ? statusCode : null;
}

@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private readonly gate = new ConcurrencyGate(PUSH_SEND_CONCURRENCY);
  private vapidKeys: Promise<VapidKeyPair> | null = null;

  constructor(
    private readonly repo: PushRepository,
    @Inject(appConfig.KEY) private readonly app: ConfigType<typeof appConfig>,
  ) {}

  async getPublicKey(): Promise<string> {
    return (await this.loadVapidKeys()).publicKey;
  }

  async subscribe(userId: number, input: SavePushSubscriptionRequest, userAgent: string | null): Promise<void> {
    if (!isAllowedPushEndpoint(input.endpoint)) {
      throw new BadRequestException('Push endpoint is not a supported browser push service');
    }
    await this.repo.upsertSubscription(userId, {
      endpoint: input.endpoint,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      userAgent: userAgent ? userAgent.slice(0, 512) : null,
    });
    const pruned = await this.repo.pruneUserSubscriptions(userId, MAX_PUSH_SUBSCRIPTIONS_PER_USER);
    this.logger.log(`[push.subscribe] [end] userId=${userId} host=${pushEndpointHost(input.endpoint)} pruned=${pruned} - push subscription saved`);
  }

  async unsubscribe(userId: number, endpoint: string): Promise<void> {
    const deleted = await this.repo.deleteSubscription(userId, endpoint);
    this.logger.log(`[push.unsubscribe] [end] userId=${userId} deleted=${deleted} - push subscription removed`);
  }

  /** Pushes to the caller's own devices only; the result tells the client whether anything arrived. */
  async sendTest(userId: number, text: { title?: string; body?: string }): Promise<PushDeliveryResult> {
    const message = buildPushMessage({ title: text.title || TEST_TITLE, body: text.body || TEST_BODY, actionUrl: '/', tag: 'push-test' });
    return this.sendToUsers([{ userId, message }]);
  }

  /**
   * Sends each message to every device of its user and drops subscriptions the push service
   * reports gone. Never throws: a push failure must not reach whoever raised the notification.
   */
  async sendToUsers(messages: UserPushMessage[]): Promise<PushDeliveryResult> {
    const result: PushDeliveryResult = { devices: 0, sent: 0, failed: 0, expired: 0 };
    if (messages.length === 0) return result;
    const startedAt = Date.now();
    try {
      const targets = await this.repo.findTargets([...new Set(messages.map((m) => m.userId))]);
      if (targets.length === 0) return result;
      const keys = await this.loadVapidKeys();
      const byUser = new Map<number, PushTarget[]>();
      for (const target of targets) byUser.set(target.userId, [...(byUser.get(target.userId) ?? []), target]);
      const sends = messages.flatMap(({ userId, message }) => (byUser.get(userId) ?? []).map((target) => ({ target, message })));
      result.devices = sends.length;

      const outcomes = await Promise.all(sends.map(({ target, message }) => this.gate.run(() => this.sendOne(target, message, keys))));
      const ids = { succeeded: [] as number[], failed: [] as number[], expired: [] as number[] };
      outcomes.forEach((outcome, index) => {
        const id = sends[index]!.target.subscriptionId;
        result[outcome]++;
        (outcome === 'sent' ? ids.succeeded : outcome === 'expired' ? ids.expired : ids.failed).push(id);
      });
      await this.repo.recordOutcomes(ids);
      this.logger.log(
        `[push.deliver] [end] users=${byUser.size} devices=${result.devices} sent=${result.sent} failed=${result.failed} expired=${result.expired} durationMs=${Date.now() - startedAt} - push delivery completed`,
      );
    } catch (err) {
      const errorClass = err instanceof Error ? err.name : 'Error';
      this.logger.warn(`[push.deliver] [fail] durationMs=${Date.now() - startedAt} errorClass=${errorClass} - push delivery failed`);
    }
    return result;
  }

  private async sendOne(target: PushTarget, message: PushMessage, keys: VapidKeyPair): Promise<SendOutcome> {
    try {
      await webPush.sendNotification({ endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } }, JSON.stringify(message), {
        vapidDetails: { subject: this.vapidSubject(), publicKey: keys.publicKey, privateKey: keys.privateKey },
        TTL: PUSH_TTL_SECONDS,
        timeout: PUSH_SEND_TIMEOUT_MS,
        urgency: 'normal',
      });
      return 'sent';
    } catch (err) {
      const statusCode = statusCodeOf(err);
      if (statusCode === 404 || statusCode === 410) return 'expired';
      const errorClass = err instanceof Error ? err.name : 'Error';
      const detail = statusCode === null && err instanceof Error ? ` error="${sanitizeLogValue(err.message)}"` : '';
      this.logger.warn(
        `[push.send] [fail] userId=${target.userId} subscriptionId=${target.subscriptionId} host=${pushEndpointHost(target.endpoint)} statusCode=${statusCode ?? 'none'} errorClass=${errorClass}${detail} - push send failed`,
      );
      return 'failed';
    }
  }

  private vapidSubject(): string {
    return this.app.appUrl.startsWith('https://') ? this.app.appUrl : FALLBACK_VAPID_SUBJECT;
  }

  private loadVapidKeys(): Promise<VapidKeyPair> {
    this.vapidKeys ??= this.resolveVapidKeys().catch((err: unknown) => {
      this.vapidKeys = null;
      throw err;
    });
    return this.vapidKeys;
  }

  private async resolveVapidKeys(): Promise<VapidKeyPair> {
    const existing = await this.repo.findVapidKeys();
    if (existing) return { publicKey: existing.publicKey, privateKey: existing.privateKey };
    const generated = webPush.generateVAPIDKeys();
    const stored = await this.repo.insertVapidKeysIfAbsent(generated.publicKey, generated.privateKey);
    if (!stored) throw new InternalServerErrorException('VAPID keys could not be stored');
    this.logger.log(`[push.vapid_keys] [end] generated=${stored.publicKey === generated.publicKey} - VAPID key pair ready`);
    return { publicKey: stored.publicKey, privateKey: stored.privateKey };
  }
}
