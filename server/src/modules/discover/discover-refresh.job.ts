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
}
