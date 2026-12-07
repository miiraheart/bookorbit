import { Module } from '@nestjs/common';

import { WorkMatchRepository } from './work-match.repository';
import { WorkMatchService } from './work-match.service';

/** The shared "same work" matcher. Depends on the database only, so any module can import it. */
@Module({
  providers: [WorkMatchRepository, WorkMatchService],
  exports: [WorkMatchService],
})
export class WorkMatchModule {}
