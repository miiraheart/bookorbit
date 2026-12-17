import { Module } from '@nestjs/common';

import { CompanionPositionRepository } from './companion-position.repository';
import { CompanionPositionService } from './companion-position.service';

/** Where somebody is in a book, for everything that must not tell her what comes after. */
@Module({
  providers: [CompanionPositionService, CompanionPositionRepository],
  exports: [CompanionPositionService],
})
export class CompanionPositionModule {}
