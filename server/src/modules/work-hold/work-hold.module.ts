import { Module } from '@nestjs/common';

import { JobsModule } from '../jobs/jobs.module';
import { WorkHoldJobSource } from './work-hold-job-source';
import { WorkHoldRepository } from './work-hold.repository';
import { WorkHoldService } from './work-hold.service';

/** The deploy's hold on new in-process work. Modules that start such work import this one and ask `WorkHoldService`. */
@Module({
  imports: [JobsModule],
  providers: [WorkHoldRepository, WorkHoldService, WorkHoldJobSource],
  exports: [WorkHoldService],
})
export class WorkHoldModule {}
