import { HttpException, HttpStatus, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';

import { DISCOVER_POLITENESS } from './discover.config';
import {
  DiscoverChallengeError,
  DiscoverFetcher,
  DiscoverRequestCapError,
  DiscoverThrottledError,
  defaultFetchDeps,
  type DiscoverFetchDeps,
} from './discover-fetcher';
import { UserRateLimiter } from './discover-limits';
import { DiscoverPace, DiscoverPausedError } from './discover-pace';
import { DiscoverSourceStops } from './discover-source-stops';
import { DISCOVER_ON_DEMAND } from './discover-sources.config';

const HOUR_MS = 60 * 60 * 1000;
/** The key the shared hourly ceiling counts under. */
const EVERYONE = 0;

/** Too many pages asked for by one user: says when to try again. */
export class DiscoverUserLimitError extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super(
      { message: 'Too many Goodreads pages asked for; try again shortly', errorCode: 'DISCOVER_RATE_LIMITED', errorMeta: { retryAfterSeconds } },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/**
 * Pages read while someone is looking, such as a list's next 100 books. They share the nightly pass's
 * pace and its pause, so the two never overlap and a challenge seen by either stops both. Each user has a
 * small allowance and everyone together a sliding hourly ceiling of page reads.
 */
@Injectable()
export class DiscoverOnDemandService {
  private readonly logger = new Logger(DiscoverOnDemandService.name);
  /** Swapped in tests so nothing really waits or leaves the box. */
  fetchDeps: DiscoverFetchDeps = defaultFetchDeps;
  private perUser: UserRateLimiter | null = null;
  private everyone: UserRateLimiter | null = null;

  constructor(
    private readonly pace: DiscoverPace,
    private readonly stops: DiscoverSourceStops,
  ) {}

  private limiters(): { perUser: UserRateLimiter; everyone: UserRateLimiter } {
    const now = () => this.fetchDeps.now();
    this.perUser ??= new UserRateLimiter(DISCOVER_ON_DEMAND.perUserLimit, DISCOVER_ON_DEMAND.perUserWindowMs, now);
    this.everyone ??= new UserRateLimiter(DISCOVER_ON_DEMAND.perHourReads, HOUR_MS, now);
    return { perUser: this.perUser, everyone: this.everyone };
  }

  /** Runs `work` with a fresh paced session, if Goodreads is not paused and this user and everyone together may still ask. */
  async run<T>(userId: number, work: (fetcher: DiscoverFetcher) => Promise<T>): Promise<T> {
    if (this.pace.isPaused(this.fetchDeps.now())) throw new ServiceUnavailableException('Goodreads asked for a pause; stored pages only for now');
    const { perUser, everyone } = this.limiters();
    if (!everyone.canTake(EVERYONE)) throw new ServiceUnavailableException('Enough Goodreads pages for this hour; try later');
    if (!perUser.tryTake(userId)) throw new DiscoverUserLimitError(perUser.retryAfterSeconds(userId));
    everyone.tryTake(EVERYONE);
    const fetcher = new DiscoverFetcher(this.fetchDeps, { ...DISCOVER_POLITENESS, maxRequestsPerRun: DISCOVER_ON_DEMAND.requestsPerRead }, this.pace);
    try {
      return await work(fetcher);
    } catch (err) {
      if (err instanceof DiscoverChallengeError || err instanceof DiscoverThrottledError) {
        await this.stops.pauseGoodreads(err, this.fetchDeps.now());
        this.logger.warn(`[discover.on_demand] [stop] - ${err.message}; Goodreads paused`);
        throw new ServiceUnavailableException('Goodreads asked for a pause; stored pages only for now');
      }
      if (err instanceof DiscoverPausedError) throw new ServiceUnavailableException('Goodreads asked for a pause; stored pages only for now');
      if (err instanceof DiscoverRequestCapError) throw new ServiceUnavailableException('This page took too many tries; try later');
      throw err;
    }
  }
}
