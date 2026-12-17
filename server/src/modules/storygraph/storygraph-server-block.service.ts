import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { StorygraphServerBlock } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { StorygraphServerBlockRow } from '../../db/schema';
import { STORYGRAPH_BLOCK_BASE_PAUSE_MS, STORYGRAPH_BLOCK_MAX_PAUSE_MS } from './storygraph.constants';
import { StorygraphSyncRunsRepository } from './storygraph-sync-runs.repository';

type RetryHandler = () => Promise<unknown>;
type BlockState = Omit<StorygraphServerBlockRow, 'id'>;

/**
 * StoryGraph's bot check blocks the server's address, not one account, so the pause is shared and kept
 * in the database: while it lasts no request goes out, and when it ends the paused runs pick up again,
 * after a restart too. The row is read once at boot and written on every change.
 */
@Injectable()
export class StorygraphServerBlockService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StorygraphServerBlockService.name);
  private state: BlockState | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private retryHandler: RetryHandler | null = null;

  constructor(private readonly repo: StorygraphSyncRunsRepository) {}

  async onModuleInit(): Promise<void> {
    this.state = await this.repo.loadBlock();
    if (this.state) this.schedule(Math.max(0, this.state.retryAt.getTime() - Date.now()));
  }

  onModuleDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  onRetry(handler: RetryHandler): void {
    this.retryHandler = handler;
  }

  isBlocked(): boolean {
    return this.state !== null && Date.now() < this.state.retryAt.getTime();
  }

  current(): StorygraphServerBlock | null {
    if (!this.isBlocked()) return null;
    return { detectedAt: this.state!.detectedAt.toISOString(), retryAt: this.state!.retryAt.toISOString() };
  }

  /** A challenge seen while a pause already runs belongs to that pause and does not lengthen it. */
  async recordBlock(userId: number): Promise<StorygraphServerBlock> {
    if (!this.isBlocked()) {
      const step = (this.state?.step ?? 0) + 1;
      const pauseMs = Math.min(STORYGRAPH_BLOCK_BASE_PAUSE_MS * 2 ** (step - 1), STORYGRAPH_BLOCK_MAX_PAUSE_MS);
      const now = Date.now();
      this.state = { detectedAt: new Date(now), retryAt: new Date(now + pauseMs), step };
      await this.repo.saveBlock(this.state);
      this.schedule(pauseMs);
      this.logger.warn(
        `[storygraph.server_block] [start] userId=${userId} step=${step} pauseMs=${pauseMs} retryAt=${this.state.retryAt.toISOString()} - StoryGraph bot check, sync paused`,
      );
    }
    return this.current()!;
  }

  async recordSuccess(): Promise<void> {
    if (!this.state) return;
    const step = this.state.step;
    this.state = null;
    await this.repo.clearBlock();
    this.logger.log(`[storygraph.server_block] [end] step=${step} - StoryGraph answered again, sync resumed`);
  }

  private schedule(delayMs: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.retry(), delayMs);
  }

  private async retry(): Promise<void> {
    this.timer = null;
    if (!this.retryHandler) return;
    try {
      await this.retryHandler();
    } catch (err) {
      const errorClass = err instanceof Error ? err.constructor.name : 'Error';
      const error = sanitizeLogValue(err instanceof Error ? err.message : String(err));
      this.logger.error(`[storygraph.server_block] [fail] errorClass=${errorClass} error="${error}" - retry after the pause failed`);
    }
  }
}
