import { Module } from '@nestjs/common';

import { BookModule } from '../book/book.module';
import { BookRequestModule } from '../book-request/book-request.module';
import { GoodreadsModule } from '../goodreads/goodreads.module';
import { DiscoverAdminController } from './discover-admin.controller';
import { DiscoverRefreshJob } from './discover-refresh.job';
import { DiscoverRefreshService } from './discover-refresh.service';
import { DiscoverController } from './discover.controller';
import { DiscoverRepository } from './discover.repository';
import { DiscoverService } from './discover.service';

@Module({
  imports: [BookModule, BookRequestModule, GoodreadsModule],
  controllers: [DiscoverController, DiscoverAdminController],
  providers: [DiscoverRepository, DiscoverRefreshService, DiscoverRefreshJob, DiscoverService],
})
export class DiscoverModule {}
