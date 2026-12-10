import { Injectable } from '@nestjs/common';

import { SystemCron } from '../../common/decorators/system-cron.decorator';
import { DiscoverRefreshService } from './discover-refresh.service';

@Injectable()
export class DiscoverRefreshJob {
  constructor(private readonly refresh: DiscoverRefreshService) {}

  @SystemCron('30 3 * * *')
  async runNightly() {
    try {
      await this.refresh.run(false);
    } catch {
      // error already logged in service
    }
  }
}
