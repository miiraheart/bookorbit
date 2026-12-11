import { Injectable, Logger } from '@nestjs/common';

import { SystemCron } from '../../common/decorators/system-cron.decorator';
import { DiscoverRefreshService } from './discover-refresh.service';

@Injectable()
export class DiscoverRefreshJob {
  private readonly logger = new Logger(DiscoverRefreshJob.name);

  constructor(private readonly refresh: DiscoverRefreshService) {}

  @SystemCron('30 3 * * *')
  async runNightly() {
    try {
      await this.refresh.run(false);
    } catch (err) {
      this.logger.error(`[discover.refresh] [fail] - ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Book checks (ownership and French edition language) on their own, after the nightly pass. */
  @SystemCron('50 4 * * *')
  async runChecks() {
    try {
      await this.refresh.checkPass();
    } catch (err) {
      this.logger.error(`[discover.checks] [fail] - ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** French sites that refused the nightly burst, read gently at another hour. */
  @SystemCron('10 14 * * *')
  async runSlow() {
    try {
      await this.refresh.slowPass();
    } catch (err) {
      this.logger.error(`[discover.refresh] [slow-fail] - ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
