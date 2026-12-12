import { Module } from '@nestjs/common';

import { BookModule } from '../book/book.module';
import { BookRequestModule } from '../book-request/book-request.module';
import { GoodreadsModule } from '../goodreads/goodreads.module';
import { MetadataFetchModule } from '../metadata-fetch/metadata-fetch.module';
import { DiscoverAdminController, DiscoverLevelsController, DiscoverSourcesController } from './discover-admin.controller';
import { CustomMetadataModule } from '../custom-metadata/custom-metadata.module';
import { DiscoverLevelsRepository } from './discover-levels.repository';
import { DiscoverLevelsService } from './discover-levels.service';
import { DiscoverCoverService } from './discover-cover.service';
import { CoverModule } from '../cover/cover.module';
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
import { DiscoverRefreshJob } from './discover-refresh.job';
import { DiscoverRefreshService } from './discover-refresh.service';
import { DiscoverUserRepository } from './discover-user.repository';
import { DiscoverController } from './discover.controller';
import { DiscoverRepository } from './discover.repository';
import { DiscoverService } from './discover.service';

@Module({
  imports: [BookModule, BookRequestModule, CoverModule, CustomMetadataModule, GoodreadsModule, MetadataFetchModule],
  controllers: [DiscoverController, DiscoverAdminController, DiscoverSourcesController, DiscoverLevelsController],
  providers: [
    DiscoverRepository,
    DiscoverHistoryRepository,
    DiscoverFrenchRepository,
    DiscoverHoldingsRepository,
    DiscoverSourcesRepository,
    DiscoverSourcesService,
    DiscoverLevelsRepository,
    DiscoverLevelsService,
    DiscoverCoverService,
    DiscoverListsRepository,
    DiscoverUserRepository,
    DiscoverPace,
    DiscoverPageCache,
    DiscoverRefreshService,
    DiscoverRefreshJob,
    DiscoverOnDemandService,
    DiscoverItemsService,
    DiscoverPageService,
    DiscoverListsService,
    DiscoverBookService,
    DiscoverService,
  ],
})
export class DiscoverModule {}
