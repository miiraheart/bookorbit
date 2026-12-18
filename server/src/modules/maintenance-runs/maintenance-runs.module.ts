import { Module } from '@nestjs/common';

import { JobsModule } from '../jobs/jobs.module';
import { MaintenanceJobSource } from './maintenance-job-source';
import { MaintenanceRunnerService } from './maintenance-runner.service';
import { MaintenanceRunsRepository } from './maintenance-runs.repository';
import { MaintenanceTaskRegistry } from './maintenance-task.registry';

/** One-off maintenance tasks (backfills run once after an upgrade) as jobs on the Jobs page. */
@Module({
  imports: [JobsModule],
  providers: [MaintenanceTaskRegistry, MaintenanceRunsRepository, MaintenanceRunnerService, MaintenanceJobSource],
  exports: [MaintenanceTaskRegistry],
})
export class MaintenanceRunsModule {}
