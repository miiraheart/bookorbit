import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { JobChangesService } from '../jobs/job-changes.service';
import { WorkHeldException } from './work-held.exception';
import { WorkHoldRepository } from './work-hold.repository';

export const WORK_HOLD_REFRESH_MS = 3_000;

export type WorkFreeListener = () => void;

/**
 * Whether a deploy holds new in-process work. Claim paths read the in-memory `held` flag, so no
 * claim costs a query; a short interval keeps it in step with the table the deploy writes.
 *
 * Held until the first read succeeds: a container the deploy just started must not take work
 * before it has seen the hold. A failed read keeps the last answer rather than guessing.
 */
@Injectable()
export class WorkHoldService implements OnApplicationBootstrap {
  private readonly logger = new Logger(WorkHoldService.name);
  private readonly freeListeners = new Set<WorkFreeListener>();
  private known = false;
  private hold: { id: string; expiresAt: Date } | null = null;
  private reading: Promise<void> | null = null;
  private readFailing = false;

  constructor(
    private readonly holds: WorkHoldRepository,
    private readonly changes: JobChangesService,
  ) {}

  get held(): boolean {
    return !this.known || this.hold !== null;
  }

  /** For work a person asked for: they get a 409 now rather than a queue they cannot see. */
  refuseWhileHeld(): void {
    if (this.held) throw new WorkHeldException(this.hold?.expiresAt ?? null);
  }

  /** Called each time work goes from held to free, including the first read after a start. */
  onFree(listener: WorkFreeListener): () => void {
    this.freeListeners.add(listener);
    return () => this.freeListeners.delete(listener);
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.refresh();
  }

  @Interval(WORK_HOLD_REFRESH_MS)
  refresh(): Promise<void> {
    this.reading ??= this.read().finally(() => {
      this.reading = null;
    });
    return this.reading;
  }

  /** Ends an active hold on an admin's word, and frees work at once rather than at the next tick. */
  async lift(id: string, userId: number): Promise<boolean> {
    const startedAt = Date.now();
    const lifted = await this.holds.lift(id, userId);
    this.logger.log(
      `[work_hold.lift] [end] holdId=${id} userId=${userId} durationMs=${Date.now() - startedAt} lifted=${lifted} - work hold lift asked`,
    );
    if (!lifted) return false;
    // A read already under way may predate the lift.
    await this.reading;
    await this.refresh();
    return true;
  }

  private async read(): Promise<void> {
    const startedAt = Date.now();
    let expired: string[];
    let active: Awaited<ReturnType<WorkHoldRepository['findActive']>>;
    try {
      expired = await this.holds.expireStale();
      active = await this.holds.findActive();
      if (active && !active.acknowledgedAt) await this.holds.acknowledge(active.id);
    } catch (error) {
      if (!this.readFailing) {
        this.logger.warn(
          `[work_hold.watch] [fail] held=${this.held} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(
            error instanceof Error ? error.message : String(error),
          )}" - work hold read failed, keeping the last answer`,
        );
      }
      this.readFailing = true;
      return;
    }
    this.readFailing = false;

    const wasHeld = this.held;
    const previousId = this.hold?.id ?? null;
    this.hold = active ? { id: active.id, expiresAt: active.expiresAt } : null;
    this.known = true;

    const durationMs = Date.now() - startedAt;
    for (const id of expired)
      this.logger.warn(`[work_hold.expire] [end] holdId=${id} durationMs=${durationMs} - work hold expired before it was released`);
    if (expired.length > 0 || previousId !== (active?.id ?? null)) {
      this.changes.notify({ type: 'work-hold', ownerId: null, state: true });
    }
    if (active && active.id !== previousId) {
      this.logger.log(`[work_hold.watch] [end] holdId=${active.id} durationMs=${durationMs} held=true - new work is held`);
    }
    if (wasHeld && !this.held) {
      this.logger.log(`[work_hold.watch] [end] durationMs=${durationMs} held=false - new work is free to start`);
      this.emitFree();
    }
  }

  private emitFree(): void {
    for (const listener of this.freeListeners) {
      try {
        listener();
      } catch (error) {
        this.logger.warn(
          `[work_hold.free] [fail] errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(
            error instanceof Error ? error.message : String(error),
          )}" - listener threw`,
        );
      }
    }
  }
}
