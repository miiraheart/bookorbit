import { Injectable, OnModuleInit } from '@nestjs/common';

import {
  ACHIEVEMENT_EVENT_BOOK_STATUS_CHANGED,
  AchievementEventsService,
  type BookStatusChangedPayload,
} from '../achievement/achievement-events.service';
import { NextUpService } from './next-up.service';

@Injectable()
export class NextUpListener implements OnModuleInit {
  constructor(
    private readonly achievementEvents: AchievementEventsService,
    private readonly nextUp: NextUpService,
  ) {}

  onModuleInit() {
    this.achievementEvents.on(ACHIEVEMENT_EVENT_BOOK_STATUS_CHANGED, (payload: BookStatusChangedPayload) => {
      if (payload.newStatus !== 'read') return;
      void this.nextUp.removeFinished(payload.userId, payload.bookId);
    });
  }
}
