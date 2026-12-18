import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';

import { sanitizeLogValue } from '../../../common/utils/log-sanitize.utils';
import { WorkHoldService } from '../../work-hold/work-hold.service';
import { RequestAutomationDeferralRepository } from './request-automation-deferral.repository';
import { RequestAutomationSearchDelay } from './request-automation-search-delay.service';
import { RequestAutomationService } from './request-automation.service';

/**
 * Runs the automated attempts a deploy's hold deferred, once work is free again: after a release,
 * and after a restart that finds no hold. One at a time and spaced like the periodic sweep, since
 * each attempt may search every enabled tracker. Each attempt re-runs every guard, so a deferral
 * whose request moved on meanwhile simply does nothing.
 */
/** A claim this old belongs to a run that stopped, whatever server holds it: no attempt runs that long. */
const STALE_CLAIM_MS = 30 * 60_000;

@Injectable()
export class RequestAutomationDrainService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RequestAutomationDrainService.name);
  /** Every claim made before this server started belongs to a run that is gone. */
  private readonly startedAt = Date.now();
  private draining: Promise<void> | null = null;
  private stopListening: (() => void) | null = null;

  constructor(
    private readonly hold: WorkHoldService,
    private readonly deferrals: RequestAutomationDeferralRepository,
    private readonly automation: RequestAutomationService,
    private readonly searchDelay: RequestAutomationSearchDelay,
  ) {}

  onModuleInit(): void {
    this.stopListening = this.hold.onFree(() => void this.drain());
  }

  onModuleDestroy(): void {
    this.stopListening?.();
  }

  drain(): Promise<void> {
    this.draining ??= this.run().finally(() => {
      this.draining = null;
    });
    return this.draining;
  }

  private async run(): Promise<void> {
    const event = 'book_request.auto_drain';
    const startedAt = Date.now();
    let taken = 0;
    let failed = 0;
    try {
      while (!this.hold.held) {
        const next = await this.deferrals.claimNext(new Date(Math.max(this.startedAt, Date.now() - STALE_CLAIM_MS)));
        if (!next) break;
        if (taken === 0) this.logger.log(`[${event}] [start] - running automated attempts deferred by a work hold`);
        if (taken > 0) await this.searchDelay.wait();
        taken++;
        const attemptStartedAt = Date.now();
        try {
          await this.automation.runDeferred(next.requestId, next.trigger);
        } catch (error) {
          failed++;
          this.logger.warn(
            `[${event}] [fail] requestId=${next.requestId} trigger=${next.trigger} durationMs=${Date.now() - attemptStartedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(
              error instanceof Error ? error.message : String(error),
            )}" - deferred attempt failed`,
          );
        }
        // Removed once its attempt ran, failed or not; a crash before this leaves it for the next drain.
        await this.deferrals.finish(next.requestId, next.claim);
      }
    } catch (error) {
      this.logger.warn(
        `[${event}] [fail] taken=${taken} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(
          error instanceof Error ? error.message : String(error),
        )}" - reading deferred attempts failed`,
      );
      return;
    }
    if (taken > 0) {
      this.logger.log(
        `[${event}] [end] taken=${taken} failed=${failed} heldAgain=${this.hold.held} durationMs=${Date.now() - startedAt} - deferred attempts run`,
      );
    }
  }
}
