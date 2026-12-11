import { Module } from '@nestjs/common';

import { BookModule } from '../book/book.module';
import { LibraryModule } from '../library/library.module';
import { AchievementModule } from '../achievement/achievement.module';
import { ReadingAttemptEventsModule } from '../user-book-status/reading-attempt-events.module';
import { CollectionController } from './collection.controller';
import { CollectionRepository } from './collection.repository';
import { CollectionService } from './collection.service';
import { NextUpController } from './next-up.controller';
import { NextUpListener } from './next-up.listener';
import { NextUpRepository } from './next-up.repository';
import { NextUpService } from './next-up.service';

@Module({
  imports: [BookModule, LibraryModule, AchievementModule, ReadingAttemptEventsModule],
  controllers: [CollectionController, NextUpController],
  providers: [CollectionService, CollectionRepository, NextUpService, NextUpRepository, NextUpListener],
  exports: [NextUpService],
})
export class CollectionModule {}
