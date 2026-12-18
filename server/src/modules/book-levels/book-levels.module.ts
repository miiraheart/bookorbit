import { Module } from '@nestjs/common';

import { DiscoverModule } from '../discover/discover.module';
import { JobsModule } from '../jobs/jobs.module';
import { StoryTextModule } from '../story-guides/text/story-text.module';
import { BookLevelMeasuring } from './book-level-measuring';
import { BookLevelsJobSource } from './book-levels-job-source';
import { BookLevelsController } from './book-levels.controller';
import { BookLevelsRepository } from './book-levels.repository';
import { BookLevelsService } from './book-levels.service';

/** Reading levels the server measures itself: the French word list, and each French book measured against it. */
@Module({
  imports: [JobsModule, DiscoverModule, StoryTextModule],
  controllers: [BookLevelsController],
  providers: [BookLevelsRepository, BookLevelsService, BookLevelsJobSource, BookLevelMeasuring],
})
export class BookLevelsModule {}
