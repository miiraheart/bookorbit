import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { StorygraphServerBlock } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { StorygraphServerBlockRow } from '../../db/schema';
import { STORYGRAPH_BLOCK_BASE_PAUSE_MS, STORYGRAPH_BLOCK_MAX_PAUSE_MS } from './storygraph.constants';
import { StorygraphSyncRunsRepository } from './storygraph-sync-runs.repository';

type RetryHandler = () => Promise<unknown>;
type BlockState = Omit<StorygraphServerBlockRow, 'id'>;

/** When resuming the paused runs fails outright, it is tried again after this long. */
const RETRY_AGAIN_MS = 5 * 60_000;

function errorFields(err: unknown): string {
  const errorClass = err instanceof Error ? err.constructor.name : 'Error';
  return `errorClass=${errorClass} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}"`;
}

/**
 * StoryGraph's bot check blocks the server's address, not one account, so the pause is shared and kept
 * in the database: while it lasts no request goes out, and when it ends the paused runs pick up again,
 * after a restart too. Memory holds the pause and its timer, so a failed database write never leaves a
 * pause without its resume; the row is what a restart reads back.
 */
@Injectable()
export class StorygraphServerBlockService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StorygraphServerBlockService.name);
  private state: BlockState | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private retryHandler: RetryHandler | null = null;

  constructor(private readonly repo: StorygraphSyncRunsRepository) {}

  /** A saved pause is honoured; with none, paused runs left by the last process resume at once. */
  async onModuleInit(): Promise<void> {
    this.state = await this.repo.loadBlock();
    this.schedule(this.state ? Math.max(0, this.state.retryAt.getTime() - Date.now()) : 0);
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
    const state = this.state;
    if (!state || !this.isBlocked()) return null;
    return { detectedAt: state.detectedAt.toISOString(), retryAt: state.retryAt.toISOString() };
  }

  /** A challenge seen while a pause already runs belongs to that pause and does not lengthen it. */
  async recordBlock(userId: number): Promise<StorygraphServerBlock> {
    const active = this.current();
    if (active) return active;
    const startedAt = Date.now();
    const step = (this.state?.step ?? 0) + 1;
    const pauseMs = Math.min(STORYGRAPH_BLOCK_BASE_PAUSE_MS * 2 ** (step - 1), STORYGRAPH_BLOCK_MAX_PAUSE_MS);
    const next: BlockState = { detectedAt: new Date(startedAt), retryAt: new Date(startedAt + pauseMs), step };
    this.state = next;
    this.schedule(pauseMs);
    const block = { detectedAt: next.detectedAt.toISOString(), retryAt: next.retryAt.toISOString() };
    try {
      await this.repo.saveBlock(next);
      this.logger.warn(
        `[storygraph.server_block] [start] userId=${userId} step=${step} pauseMs=${pauseMs} retryAt=${block.retryAt} - StoryGraph bot check, sync paused`,
      );
    } catch (err) {
      this.logger.error(
        `[storygraph.server_block] [fail] userId=${userId} step=${step} durationMs=${Date.now() - startedAt} ${errorFields(err)} - pause holds until ${block.retryAt} but was not saved`,
      );
    }
    return block;
  }

  /**
   * Only a request sent after the pause ended proves StoryGraph answers again; one already on its way
   * when the bot check came says nothing. The saved row goes first, so a failed delete is tried again
   * by the next success instead of coming back at the next restart.
   */
  async recordSuccess(sentAt: number): Promise<void> {
    const state = this.state;
    if (!state || sentAt < state.retryAt.getTime()) return;
    const startedAt = Date.now();
    try {
      await this.repo.clearBlock();
    } catch (err) {
      this.logger.error(
        `[storygraph.server_block] [fail] step=${state.step} durationMs=${Date.now() - startedAt} ${errorFields(err)} - pause row not cleared, retried on the next answer`,
      );
      return;
    }
    if (this.state !== state) return;
    this.state = null;
    this.logger.log(
      `[storygraph.server_block] [end] step=${state.step} durationMs=${Date.now() - state.detectedAt.getTime()} - StoryGraph answered again, sync resumed`,
    );
    this.schedule(0);
  }

  private schedule(delayMs: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.retry(), delayMs);
  }

  private async retry(): Promise<void> {
    this.timer = null;
    if (!this.retryHandler) return;
    const startedAt = Date.now();
    try {
      await this.retryHandler();
    } catch (err) {
      this.logger.error(
        `[storygraph.server_block] [fail] durationMs=${Date.now() - startedAt} retryInMs=${RETRY_AGAIN_MS} ${errorFields(err)} - resuming the paused runs failed`,
      );
      if (!this.timer) this.schedule(RETRY_AGAIN_MS);
    }
  }
}
