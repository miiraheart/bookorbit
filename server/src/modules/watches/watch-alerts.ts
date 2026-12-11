import { Injectable, Logger } from '@nestjs/common';
import type { NotificationType } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { NotificationService } from '../notification/notification.service';
import { WatchesRepository } from './watches.repository';

export interface PendingAlert {
  userId: number;
  /** Alerts with the same group are sent as one notification: a series, or a single watch. */
  group: string;
  type: NotificationType;
  /** The line this alert adds: a book title, with its format or date. */
  line: string;
  dedupeKey: string;
  watchId: number | null;
  trackId: number | null;
  actionUrl: string;
  title: (count: number) => string;
  meta?: Record<string, unknown>;
}

/**
 * Collects a pass's alerts, writes each one to the alert-once ledger, and sends what is new as one
 * notification (bell and push) per group and kind: a series never gets more than one push per
 * kind of news in a check.
 */
export class AlertBatch {
  private readonly alerts: PendingAlert[] = [];

  add(alert: PendingAlert): void {
    this.alerts.push(alert);
  }

  get size(): number {
    return this.alerts.length;
  }

  drain(): PendingAlert[] {
    return this.alerts.splice(0, this.alerts.length);
  }
}

@Injectable()
export class WatchAlertsService {
  private readonly logger = new Logger(WatchAlertsService.name);

  constructor(
    private readonly repository: WatchesRepository,
    private readonly notifications: NotificationService,
  ) {}

  async flush(batch: AlertBatch): Promise<number> {
    const fresh: PendingAlert[] = [];
    for (const alert of batch.drain()) {
      const isNew = await this.repository.recordEvent({
        userId: alert.userId,
        watchId: alert.watchId,
        trackId: alert.trackId,
        kind: alert.type,
        dedupeKey: alert.dedupeKey,
        payload: { line: alert.line, ...(alert.meta ?? {}) },
      });
      if (isNew) fresh.push(alert);
    }
    const groups = new Map<string, PendingAlert[]>();
    for (const alert of fresh) {
      const key = `${alert.userId}|${alert.group}|${alert.type}`;
      groups.set(key, [...(groups.get(key) ?? []), alert]);
    }
    for (const alerts of groups.values()) {
      const first = alerts[0]!;
      try {
        await this.notifications.notify({
          type: first.type,
          title: first.title(alerts.length),
          message: alerts
            .map((alert) => alert.line)
            .slice(0, 8)
            .join('\n'),
          actionUrl: first.actionUrl,
          meta: { ...(first.meta ?? {}), count: alerts.length },
          scope: { kind: 'user', userId: first.userId },
        });
      } catch (error) {
        this.logger.warn(
          `[watches.alert] [fail] userId=${first.userId} type=${first.type} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - alert recorded, notification not sent`,
        );
      }
    }
    return fresh.length;
  }
}
