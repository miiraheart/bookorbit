import { Injectable, OnModuleInit } from '@nestjs/common';

import {
  ACHIEVEMENT_EVENT_BOOK_STATUS_CHANGED,
  AchievementEventsService,
  type BookStatusChangedPayload,
} from '../achievement/achievement-events.service';
import { READING_FINISHED, ReadingAttemptEventsService, type ReadingFinishedPayload } from '../user-book-status/reading-attempt-events.service';
import { NextUpService } from './next-up.service';

/**
 * Status writers announce a finished book one of two ways: the status services, KOReader stats and
 * book merge as a status change, the reading history editor and the migration import as finished
 * books. Both end the same way.
 */
@Injectable()
export class NextUpListener implements OnModuleInit {
  constructor(
    private readonly achievementEvents: AchievementEventsService,
    private readonly readingAttemptEvents: ReadingAttemptEventsService,
    private readonly nextUp: NextUpService,
  ) {}

  onModuleInit() {
    this.achievementEvents.on(ACHIEVEMENT_EVENT_BOOK_STATUS_CHANGED, (payload: BookStatusChangedPayload) => {
      if (payload.newStatus !== 'read') return;
      void this.nextUp.removeFinished(payload.userId, [payload.bookId]);
    });
    this.readingAttemptEvents.on(READING_FINISHED, (payload: ReadingFinishedPayload) => {
      void this.nextUp.removeFinished(payload.userId, payload.bookIds);
    });
  }
}
