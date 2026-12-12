import { Module } from '@nestjs/common';

import { BookModule } from '../book/book.module';
import { JobsModule } from '../jobs/jobs.module';
import { GoodreadsController } from './goodreads.controller';
import { GoodreadsRepository } from './goodreads.repository';
import { GoodreadsService } from './goodreads.service';
import { GoodreadsSyncJobSource } from './goodreads-sync-job-source';

@Module({
  imports: [BookModule, JobsModule],
  controllers: [GoodreadsController],
  providers: [GoodreadsRepository, GoodreadsService, GoodreadsSyncJobSource],
  exports: [GoodreadsRepository],
})
export class GoodreadsModule {}
