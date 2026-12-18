import { Module } from '@nestjs/common';

import { JobsModule } from '../jobs/jobs.module';
import { ReadAloudPairsDataModule } from '../read-aloud-pairs/read-aloud-pairs-data.module';
import { ReadAlongIndexJobSource } from './read-along-index-job-source';
import { ReadAlongIndexRunsRepository } from './read-along-index-runs.repository';
import { ReadAlongIndexService } from './read-along-index.service';

/** The read-along index job and its runs on the Jobs page. */
@Module({
  imports: [ReadAloudPairsDataModule, JobsModule],
  providers: [ReadAlongIndexRunsRepository, ReadAlongIndexService, ReadAlongIndexJobSource],
  exports: [ReadAlongIndexService],
})
export class ReadAlongIndexModule {}
