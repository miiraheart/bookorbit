import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { BookModule } from '../book/book.module';
import { BookLinkModule } from '../book-link/book-link.module';
import { BookRequestModule } from '../book-request/book-request.module';
import { NotificationModule } from '../notification/notification.module';
import { ReadAloudPairsDataModule } from '../read-aloud-pairs/read-aloud-pairs-data.module';
import { ReadAloudPairsModule } from '../read-aloud-pairs/read-aloud-pairs.module';
import { SeriesCatalogModule } from '../series-catalog/series-catalog.module';
import { UserBookStatusModule } from '../user-book-status/user-book-status.module';
import { AudnexusDatesClient } from './audnexus-dates.client';
import { CalendarFeedRepository } from './calendar-feed.repository';
import { SeriesNudgesRepository } from './series-nudges.repository';
import { SeriesNudgesService } from './series-nudges.service';
import { WatchAlertsService } from './watch-alerts';
import { WatchCalendarService } from './watch-calendar.service';
import { WatchFollowService } from './watch-follow.service';
import { WatchAuthorService } from './watch-author.service';
import { WatchDownloadService } from './watch-download.service';
import { WatchPassService } from './watch-pass.service';
import { WatchUpgradeRequestService } from './watch-upgrade-request.service';
import { WatchUpgradeService } from './watch-upgrade.service';
import { WatchUpgradesRepository } from './watch-upgrades.repository';
import { CalendarFeedController, WatchesController } from './watches.controller';
import { WatchesRepository } from './watches.repository';

/** Follow and Monitor for series and books, with the passes, alerts, calendar and nudges behind them. */
@Module({
  imports: [
    AuthModule,
    BookModule,
    BookLinkModule,
    BookRequestModule,
    NotificationModule,
    ReadAloudPairsDataModule,
    ReadAloudPairsModule,
    SeriesCatalogModule,
    UserBookStatusModule,
  ],
  controllers: [WatchesController, CalendarFeedController],
  providers: [
    AudnexusDatesClient,
    CalendarFeedRepository,
    SeriesNudgesRepository,
    SeriesNudgesService,
    WatchAlertsService,
    WatchCalendarService,
    WatchAuthorService,
    WatchDownloadService,
    WatchFollowService,
    WatchPassService,
    WatchUpgradeRequestService,
    WatchUpgradeService,
    WatchUpgradesRepository,
    WatchesRepository,
  ],
})
export class WatchesModule {}
