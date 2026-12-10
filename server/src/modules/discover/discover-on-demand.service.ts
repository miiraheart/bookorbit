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
import { DiscoverPace } from './discover-pace';
import { DISCOVER_ON_DEMAND } from './discover-sources.config';

const HOUR_MS = 60 * 60 * 1000;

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
 * pace, so the two never overlap. Each user has a small allowance, everyone together an hourly cap, and a
 * bot challenge or a lasting throttle pauses all of it instead of pressing on.
 */
@Injectable()
export class DiscoverOnDemandService {
  private readonly logger = new Logger(DiscoverOnDemandService.name);
  /** Swapped in tests so nothing really waits or leaves the box. */
  fetchDeps: DiscoverFetchDeps = defaultFetchDeps;
  private limiter: UserRateLimiter | null = null;
  private fetcher: DiscoverFetcher | null = null;
  private windowStartedAt = 0;
  private pausedUntil = 0;

  constructor(private readonly pace: DiscoverPace) {}

  private userLimiter(): UserRateLimiter {
    this.limiter ??= new UserRateLimiter(DISCOVER_ON_DEMAND.perUserLimit, DISCOVER_ON_DEMAND.perUserWindowMs, () => this.fetchDeps.now());
    return this.limiter;
  }

  private session(now: number): DiscoverFetcher {
    if (!this.fetcher || now - this.windowStartedAt >= HOUR_MS) {
      this.fetcher = new DiscoverFetcher(this.fetchDeps, { ...DISCOVER_POLITENESS, maxRequestsPerRun: DISCOVER_ON_DEMAND.perHourCap }, this.pace);
      this.windowStartedAt = now;
    }
    return this.fetcher;
  }

  /** Runs `work` with the shared session, if this user and everyone together may still ask Goodreads. */
  async run<T>(userId: number, work: (fetcher: DiscoverFetcher) => Promise<T>): Promise<T> {
    const now = this.fetchDeps.now();
    if (now < this.pausedUntil) throw new ServiceUnavailableException('Goodreads asked for a pause; stored pages only for now');
    const limiter = this.userLimiter();
    if (!limiter.tryTake(userId)) throw new DiscoverUserLimitError(limiter.retryAfterSeconds(userId));
    try {
      return await work(this.session(now));
    } catch (err) {
      if (err instanceof DiscoverChallengeError || err instanceof DiscoverThrottledError) {
        this.pausedUntil = this.fetchDeps.now() + DISCOVER_ON_DEMAND.challengeCooldownMs;
        this.logger.warn(`[discover.on_demand] [stop] - ${err.message}; paused`);
        throw new ServiceUnavailableException('Goodreads asked for a pause; stored pages only for now');
      }
      if (err instanceof DiscoverRequestCapError) throw new ServiceUnavailableException('Enough Goodreads pages for this hour; try later');
      throw err;
    }
  }
}
