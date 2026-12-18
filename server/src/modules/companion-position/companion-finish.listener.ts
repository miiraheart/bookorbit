import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { ReadStatus } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import {
  ACHIEVEMENT_EVENT_BOOK_STATUS_CHANGED,
  AchievementEventsService,
  type BookStatusChangedPayload,
} from '../achievement/achievement-events.service';
import { FINISHED } from './companion-position.service';
import { CompanionPositionRepository } from './companion-position.repository';

const isFinished = (status: string | null) => status !== null && FINISHED.includes(status as ReadStatus);

/**
 * Only a finish she marks herself replaces where she said she is in a book. Nothing read later can
 * tell her mark apart (an edit of a read her device finished is written as hers too), so the place is
 * cleared here, as the status moves to finished, when she is the one who set it. A missed event leaves
 * her place holding.
 */
@Injectable()
export class CompanionFinishListener implements OnModuleInit {
  private readonly logger = new Logger(CompanionFinishListener.name);

  constructor(
    private readonly achievementEvents: AchievementEventsService,
    private readonly repository: CompanionPositionRepository,
  ) {}

  onModuleInit() {
    this.achievementEvents.on(ACHIEVEMENT_EVENT_BOOK_STATUS_CHANGED, (payload: BookStatusChangedPayload) => {
      if (!isFinished(payload.newStatus) || isFinished(payload.previousStatus)) return;
      void this.clearIfMarkedByHand(payload.userId, payload.bookId);
    });
  }

  async clearIfMarkedByHand(userId: number, bookId: number): Promise<void> {
    const startedAt = Date.now();
    try {
      if ((await this.repository.statusSource(userId, bookId)) !== 'manual') return;
      await this.repository.clearOverride(userId, bookId);
    } catch (error) {
      this.logger.warn(
        `[companion.finish_clear] [fail] userId=${userId} bookId=${bookId} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - clearing the set place failed`,
      );
    }
  }
}
