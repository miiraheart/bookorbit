import { Module } from '@nestjs/common';

import { StoryGuidesModule } from '../story-guides/story-guides.module';
import { CompanionPositionService } from './companion-position.service';
import { StoryCompanionController } from './story-companion.controller';
import { StoryCompanionRepository } from './story-companion.repository';
import { StoryCompanionService } from './story-companion.service';

@Module({
  imports: [StoryGuidesModule],
  controllers: [StoryCompanionController],
  providers: [StoryCompanionService, CompanionPositionService, StoryCompanionRepository],
})
export class StoryCompanionModule {}
