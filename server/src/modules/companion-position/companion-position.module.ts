import { Module } from '@nestjs/common';

import { AchievementModule } from '../achievement/achievement.module';
import { CompanionFinishListener } from './companion-finish.listener';
import { CompanionPositionRepository } from './companion-position.repository';
import { CompanionPositionService } from './companion-position.service';

/** Where somebody is in a book, for everything that must not tell her what comes after. */
@Module({
  imports: [AchievementModule],
  providers: [CompanionPositionService, CompanionPositionRepository, CompanionFinishListener],
  exports: [CompanionPositionService],
})
export class CompanionPositionModule {}
