import { Module } from '@nestjs/common';

import { AchievementModule } from '../achievement/achievement.module';
import { BookModule } from '../book/book.module';
import { JobsModule } from '../jobs/jobs.module';
import { LibraryModule } from '../library/library.module';
import { StorygraphAutoSyncSchedulerService } from './storygraph-auto-sync-scheduler.service';
import { StorygraphBookMatchService } from './storygraph-book-match.service';
import { StorygraphClientService } from './storygraph-client.service';
import { StorygraphController } from './storygraph.controller';
import { StorygraphEventListener } from './storygraph-event-listener.service';
import { StorygraphQueueService } from './storygraph-queue.service';
import { StorygraphRepository } from './storygraph.repository';
import { StorygraphServerBlockService } from './storygraph-server-block.service';
import { StorygraphSettingsService } from './storygraph-settings.service';
import { StorygraphSyncJobSource } from './storygraph-sync-job-source';
import { StorygraphSyncRunsRepository } from './storygraph-sync-runs.repository';
import { StorygraphSyncRunsService } from './storygraph-sync-runs.service';
import { StorygraphSyncService } from './storygraph-sync.service';

@Module({
  imports: [AchievementModule, BookModule, JobsModule, LibraryModule],
  controllers: [StorygraphController],
  providers: [
    StorygraphSyncRunsRepository,
    StorygraphSyncRunsService,
    StorygraphServerBlockService,
    StorygraphQueueService,
    StorygraphClientService,
    StorygraphRepository,
    StorygraphSettingsService,
    StorygraphBookMatchService,
    StorygraphSyncService,
    StorygraphAutoSyncSchedulerService,
    StorygraphEventListener,
    StorygraphSyncJobSource,
  ],
  exports: [StorygraphSyncService, StorygraphSettingsService],
})
export class StorygraphModule {}
