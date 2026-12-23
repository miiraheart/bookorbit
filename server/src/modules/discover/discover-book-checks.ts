import type { Logger } from '@nestjs/common';
import { CronTime } from 'cron';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { SYSTEM_TIME_ZONE } from '../../common/utils/timezone.utils';
import { DiscoverChallengeError, DiscoverFetcher, DiscoverThrottledError, type DiscoverFetchDeps, type DiscoverPoliteness } from './discover-fetcher';
import type { DiscoverFrenchRepository } from './discover-french.repository';
import { DISCOVER_OWNERSHIP } from './discover-holdings';
import type { DiscoverHoldingsRepository } from './discover-holdings.repository';
import { settleOwnership } from './discover-ownership-pass';
import type { DiscoverPace } from './discover-pace';
import { CHECKS_STOP, type DiscoverSourceStops, type SiteStopError, type SourceStop } from './discover-source-stops';
import { DISCOVER_NIGHTLY_CRON } from './discover-sources.config';

/** What the book checks need from the pass that runs them. */
export interface BookChecksRun {
  fetchDeps: DiscoverFetchDeps;
  politeness: DiscoverPoliteness;
  pace: DiscoverPace;
  holdings: DiscoverHoldingsRepository;
  store: DiscoverFrenchRepository;
  stops: Pick<DiscoverSourceStops, 'active' | 'stop'>;
  /** The pass the checks run in, which a stop names. */
  runId: number | null;
  logger: Logger;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function logFail(run: BookChecksRun, event: string, startedAt: number, err: unknown, note: string): void {
  run.logger.warn(
    `${event} [fail] durationMs=${run.fetchDeps.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(message(err))}" - ${note}`,
  );
}

/**
 * Stops the checks until the next nightly start after the stop itself, so checks that crossed that start are not
 * stopped only until a time already past. False when the stop could not be written.
 */
async function stopChecks(run: BookChecksRun, err: SiteStopError): Promise<boolean> {
  const at = run.fetchDeps.now();
  const nextNight = new CronTime(DISCOVER_NIGHTLY_CRON, SYSTEM_TIME_ZONE).getNextDateFrom(new Date(at)).toMillis();
  try {
    await run.stops.stop(CHECKS_STOP, err, at, Math.min(DISCOVER_OWNERSHIP.stopMs, nextNight - at), run.runId);
    return true;
  } catch (err) {
    logFail(run, '[discover.checks_stop]', at, err, 'book checks stop not saved');
    return false;
  }
}

/**
 * The book checks of `settleOwnership` after the pass, on their own allowance and wider spacing. Goodreads
 * challenges its book pages more readily than its lists and charts, so a challenge or throttle here stops only the
 * checks, until the next night: the pass keeps its result and the shared pace is not paused. Returns the requests
 * spent.
 */
export async function checkBooks(run: BookChecksRun): Promise<number> {
  const now = run.fetchDeps.now();
  const budget = DISCOVER_OWNERSHIP.checksPerNight;
  run.logger.log(`[discover.checks] [start] budget=${budget} - book checks started`);
  let stopped: SourceStop | null;
  try {
    stopped = await run.stops.active(CHECKS_STOP, now);
  } catch (err) {
    // An unreadable stop may be an active one: the checks wait rather than risk asking Goodreads during it.
    logFail(run, '[discover.checks]', now, err, 'book checks skipped, their stop could not be read');
    return 0;
  }
  if (stopped) {
    run.logger.log(
      `[discover.checks] [end] durationMs=${run.fetchDeps.now() - now} skipped=true until=${stopped.until} code=${stopped.code} - book checks still stopped`,
    );
    return 0;
  }
  const fetcher = new DiscoverFetcher(
    run.fetchDeps,
    { ...run.politeness, spacingMs: Math.max(run.politeness.spacingMs, DISCOVER_OWNERSHIP.spacingMs), maxRequestsPerRun: budget },
    run.pace,
  );
  try {
    await settleOwnership(fetcher, run.holdings, run.store, now, budget);
    run.logger.log(`[discover.checks] [end] durationMs=${run.fetchDeps.now() - now} requests=${fetcher.requests} - book checks completed`);
  } catch (err) {
    // Nothing in the checks ends the pass: a site's stop is kept for the checks alone, anything else waits a night.
    const siteStop = err instanceof DiscoverChallengeError || err instanceof DiscoverThrottledError;
    const saved = siteStop ? await stopChecks(run, err) : false;
    run.logger.warn(
      `[discover.checks] [fail] durationMs=${run.fetchDeps.now() - now} requests=${fetcher.requests} stopped=${siteStop} stopSaved=${saved} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(message(err))}" - book checks stopped, the pass stands`,
    );
  }
  return fetcher.requests;
}
