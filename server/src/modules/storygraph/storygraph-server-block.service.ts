import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type { StorygraphServerBlock } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { STORYGRAPH_BLOCK_BASE_PAUSE_MS, STORYGRAPH_BLOCK_MAX_PAUSE_MS } from './storygraph.constants';

type RetryHandler = (userId: number) => Promise<unknown>;

/**
 * StoryGraph's bot check blocks the server's address, not one account, so the pause is shared:
 * while it lasts no request goes out, and the accounts that wanted to sync are retried once it ends.
 */
@Injectable()
export class StorygraphServerBlockService implements OnModuleDestroy {
  private readonly logger = new Logger(StorygraphServerBlockService.name);
  private readonly waiting = new Set<number>();
  private detectedAt: number | null = null;
  private retryAt: number | null = null;
  private strikes = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private retryHandler: RetryHandler | null = null;

  onRetry(handler: RetryHandler): void {
    this.retryHandler = handler;
  }

  isBlocked(): boolean {
    return this.retryAt !== null && Date.now() < this.retryAt;
  }

  current(): StorygraphServerBlock | null {
    if (!this.isBlocked() || this.detectedAt === null || this.retryAt === null) return null;
    return { detectedAt: new Date(this.detectedAt).toISOString(), retryAt: new Date(this.retryAt).toISOString() };
  }

  /** A challenge seen while a pause already runs belongs to that pause and does not lengthen it. */
  recordBlock(userId: number): StorygraphServerBlock {
    this.waiting.add(userId);
    if (!this.isBlocked()) {
      const now = Date.now();
      const pauseMs = Math.min(STORYGRAPH_BLOCK_BASE_PAUSE_MS * 2 ** this.strikes, STORYGRAPH_BLOCK_MAX_PAUSE_MS);
      this.strikes += 1;
      this.detectedAt = now;
      this.retryAt = now + pauseMs;
      this.schedule(pauseMs);
      this.logger.warn(
        `[storygraph.server_block] [start] userId=${userId} strikes=${this.strikes} pauseMs=${pauseMs} retryAt=${new Date(this.retryAt).toISOString()} - StoryGraph bot check, sync paused`,
      );
    }
    return this.current()!;
  }

  deferUntilClear(userId: number): void {
    this.waiting.add(userId);
  }

  recordSuccess(): void {
    if (this.strikes === 0) return;
    this.logger.log(`[storygraph.server_block] [end] strikes=${this.strikes} - StoryGraph answered again, sync resumed`);
    this.strikes = 0;
    this.detectedAt = null;
    this.retryAt = null;
  }

  onModuleDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(pauseMs: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.retryWaiting(), pauseMs);
  }

  private async retryWaiting(): Promise<void> {
    this.timer = null;
    const users = [...this.waiting];
    this.waiting.clear();
    if (!this.retryHandler) return;
    for (const userId of users) {
      await this.retryHandler(userId).catch((err: unknown) => {
        const errorClass = err instanceof Error ? err.constructor.name : 'Error';
        const error = sanitizeLogValue(err instanceof Error ? err.message : String(err));
        this.logger.error(
          `[storygraph.server_block] [fail] userId=${userId} errorClass=${errorClass} error="${error}" - retry after the pause failed`,
        );
      });
    }
  }
}
