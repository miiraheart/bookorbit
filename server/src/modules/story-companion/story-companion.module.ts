import { Module } from '@nestjs/common';

import { AchievementModule } from '../achievement/achievement.module';
import { StoryGuidesModule } from '../story-guides/story-guides.module';
import { CompanionFinishListener } from './companion-finish.listener';
import { CompanionPositionService } from './companion-position.service';
import { StoryCompanionController } from './story-companion.controller';
import { StoryCompanionRepository } from './story-companion.repository';
import { StoryCompanionService } from './story-companion.service';

@Module({
  imports: [StoryGuidesModule, AchievementModule],
  controllers: [StoryCompanionController],
  providers: [StoryCompanionService, CompanionPositionService, StoryCompanionRepository, CompanionFinishListener],
})
export class StoryCompanionModule {}
