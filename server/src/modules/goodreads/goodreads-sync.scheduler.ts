import { Injectable, Logger } from '@nestjs/common';

import { SystemCron } from '../../common/decorators/system-cron.decorator';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { GoodreadsSyncRunsService } from './goodreads-sync-runs.service';
import { GoodreadsSyncService } from './goodreads-sync.service';
import { GoodreadsRepository } from './goodreads.repository';

/**
 * When the in-app Goodreads sync runs on its own: every 6 hours for every account with a source the app
 * reads (at 01:15, 07:15, 13:15 and 19:15, away from Discover's passes at 03:30 and 14:10), and every
 * minute for passes paused by the shared Goodreads pause whose wait is over. Nothing is asked of
 * Goodreads while the pause is on: those passes wait as paused.
 */
@Injectable()
export class GoodreadsSyncScheduler {
  private readonly logger = new Logger(GoodreadsSyncScheduler.name);

  constructor(
    private readonly sources: GoodreadsRepository,
    private readonly sync: GoodreadsSyncService,
    private readonly runs: GoodreadsSyncRunsService,
  ) {}

  @SystemCron('15 1,7,13,19 * * *')
  async scheduled(): Promise<void> {
    const startedAt = Date.now();
    try {
      const users = await this.sources.usersWithAppSources();
      for (const userId of users) await this.sync.request(userId, 'scheduled');
      const pruned = await this.runs.prune();
      this.logger.log(
        `[goodreads.sync_schedule] [end] durationMs=${Date.now() - startedAt} users=${users.length} prunedRuns=${pruned} - scheduled goodreads passes started`,
      );
    } catch (err) {
      this.logger.error(
        `[goodreads.sync_schedule] [fail] durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.constructor.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - scheduled goodreads passes not started`,
      );
    }
  }

  @SystemCron('* * * * *')
  async resume(): Promise<void> {
    const startedAt = Date.now();
    try {
      await this.sync.resumeDue();
    } catch (err) {
      this.logger.error(
        `[goodreads.sync_resume] [fail] durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.constructor.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - paused goodreads passes not resumed`,
      );
    }
  }
}
