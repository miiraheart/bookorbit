import { Module } from '@nestjs/common';

import { BookModule } from '../book/book.module';
import { BookRequestModule } from '../book-request/book-request.module';
import { GoodreadsModule } from '../goodreads/goodreads.module';
import { JobsModule } from '../jobs/jobs.module';
import { MetadataFetchModule } from '../metadata-fetch/metadata-fetch.module';
import { DiscoverAdminController, DiscoverSourcesController } from './discover-admin.controller';
import { DiscoverSourcesRepository } from './discover-sources.repository';
import { DiscoverSourcesService } from './discover-sources.service';
import { DiscoverBookService } from './discover-book.service';
import { DiscoverFrenchRepository } from './discover-french.repository';
import { DiscoverHoldingsRepository } from './discover-holdings.repository';
import { DiscoverHistoryRepository } from './discover-history.repository';
import { DiscoverItemsService } from './discover-items.service';
import { DiscoverListsRepository } from './discover-lists.repository';
import { DiscoverListsService } from './discover-lists.service';
import { DiscoverOnDemandService } from './discover-on-demand.service';
import { DiscoverPace } from './discover-pace';
import { DiscoverPageCache } from './discover-page-cache';
import { DiscoverPageService } from './discover-page.service';
import { DiscoverPassTracker } from './discover-pass-tracker';
import { DiscoverRefreshJobSource } from './discover-refresh-job-source';
import { DiscoverRefreshRunsRepository } from './discover-refresh-runs.repository';
import { DiscoverSourcePauseJobSource } from './discover-source-pause-job-source';
import { DiscoverSourceStops } from './discover-source-stops';
import { DiscoverSourceStopsRepository } from './discover-source-stops.repository';
import { DiscoverRefreshRunsService } from './discover-refresh-runs.service';
import { DiscoverRefreshJob } from './discover-refresh.job';
import { DiscoverRefreshService } from './discover-refresh.service';
import { DiscoverUserRepository } from './discover-user.repository';
import { DiscoverController } from './discover.controller';
import { DiscoverRepository } from './discover.repository';
import { DiscoverService } from './discover.service';

@Module({
  imports: [BookModule, BookRequestModule, GoodreadsModule, JobsModule, MetadataFetchModule],
  controllers: [DiscoverController, DiscoverAdminController, DiscoverSourcesController],
  providers: [
    DiscoverRepository,
    DiscoverHistoryRepository,
    DiscoverFrenchRepository,
    DiscoverHoldingsRepository,
    DiscoverSourcesRepository,
    DiscoverSourcesService,
    DiscoverListsRepository,
    DiscoverUserRepository,
    DiscoverPace,
    DiscoverPageCache,
    DiscoverRefreshRunsRepository,
    DiscoverRefreshRunsService,
    DiscoverPassTracker,
    DiscoverRefreshService,
    DiscoverRefreshJob,
    DiscoverRefreshJobSource,
    DiscoverSourceStopsRepository,
    DiscoverSourceStops,
    DiscoverSourcePauseJobSource,
    DiscoverOnDemandService,
    DiscoverItemsService,
    DiscoverPageService,
    DiscoverListsService,
    DiscoverBookService,
    DiscoverService,
  ],
})
export class DiscoverModule {}
