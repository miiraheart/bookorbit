import { Module } from '@nestjs/common';

import { BookModule } from '../book/book.module';
import { GoodreadsHttpModule } from '../goodreads-http/goodreads-http.module';
import { JobsModule } from '../jobs/jobs.module';
import { GoodreadsController } from './goodreads.controller';
import { GoodreadsItemsRepository } from './goodreads-items.repository';
import { GoodreadsMatchingRepository } from './goodreads-matching.repository';
import { GoodreadsRepository } from './goodreads.repository';
import { GoodreadsShelvesService } from './goodreads-shelves.service';
import { GoodreadsSyncJobSource } from './goodreads-sync-job-source';
import { GoodreadsSyncRunsRepository } from './goodreads-sync-runs.repository';
import { GoodreadsSyncRunsService } from './goodreads-sync-runs.service';
import { GoodreadsSyncScheduler } from './goodreads-sync.scheduler';
import { GoodreadsSyncService } from './goodreads-sync.service';
import { GoodreadsService } from './goodreads.service';

@Module({
  imports: [BookModule, GoodreadsHttpModule, JobsModule],
  controllers: [GoodreadsController],
  providers: [
    GoodreadsRepository,
    GoodreadsItemsRepository,
    GoodreadsMatchingRepository,
    GoodreadsSyncRunsRepository,
    GoodreadsSyncRunsService,
    GoodreadsSyncService,
    GoodreadsSyncScheduler,
    GoodreadsSyncJobSource,
    GoodreadsService,
    GoodreadsShelvesService,
  ],
  exports: [GoodreadsShelvesService],
})
export class GoodreadsModule {}
