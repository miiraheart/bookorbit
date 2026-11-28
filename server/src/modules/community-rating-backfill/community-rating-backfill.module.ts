import { Module } from '@nestjs/common';

import { MetadataFetchModule } from '../metadata-fetch/metadata-fetch.module';
import { CommunityRatingBackfillController } from './community-rating-backfill.controller';
import { CommunityRatingBackfillRepository } from './community-rating-backfill.repository';
import { CommunityRatingBackfillService } from './community-rating-backfill.service';

@Module({
  imports: [MetadataFetchModule],
  controllers: [CommunityRatingBackfillController],
  providers: [CommunityRatingBackfillRepository, CommunityRatingBackfillService],
})
export class CommunityRatingBackfillModule {}
