import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { BookRequestModule } from '../book-request/book-request.module';
import { NotificationModule } from '../notification/notification.module';
import { SeriesCatalogModule } from '../series-catalog/series-catalog.module';
import { AudnexusDatesClient } from './audnexus-dates.client';
import { CalendarFeedRepository } from './calendar-feed.repository';
import { SeriesNudgesRepository } from './series-nudges.repository';
import { SeriesNudgesService } from './series-nudges.service';
import { WatchAlertsService } from './watch-alerts';
import { WatchCalendarService } from './watch-calendar.service';
import { WatchFollowService } from './watch-follow.service';
import { WatchPassService } from './watch-pass.service';
import { CalendarFeedController, WatchesController } from './watches.controller';
import { WatchesRepository } from './watches.repository';

/** Follow and Monitor for series and books, with the passes, alerts, calendar and nudges behind them. */
@Module({
  imports: [AuthModule, BookRequestModule, NotificationModule, SeriesCatalogModule],
  controllers: [WatchesController, CalendarFeedController],
  providers: [
    AudnexusDatesClient,
    CalendarFeedRepository,
    SeriesNudgesRepository,
    SeriesNudgesService,
    WatchAlertsService,
    WatchCalendarService,
    WatchFollowService,
    WatchPassService,
    WatchesRepository,
  ],
})
export class WatchesModule {}
