import { Module } from '@nestjs/common';

import { CompanionPositionModule } from '../companion-position/companion-position.module';
import { StoryGuidesModule } from '../story-guides/story-guides.module';
import { StoryCompanionController } from './story-companion.controller';
import { StoryCompanionRepository } from './story-companion.repository';
import { StoryCompanionService } from './story-companion.service';

@Module({
  imports: [StoryGuidesModule, CompanionPositionModule],
  controllers: [StoryCompanionController],
  providers: [StoryCompanionService, StoryCompanionRepository],
})
export class StoryCompanionModule {}
