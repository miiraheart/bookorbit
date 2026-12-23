import { Injectable } from '@nestjs/common';
import { DISCOVER_CHECKS_STOP, type DiscoverStopCode, type DiscoverStoppable } from '@bookorbit/types';

import { JobChangesService } from '../jobs/job-changes.service';
import { DiscoverChallengeError, type DiscoverThrottledError } from './discover-fetcher';
import { DiscoverSourceStopsRepository } from './discover-source-stops.repository';

const DAY = 24 * 60 * 60 * 1000;

export const DISCOVER_SOURCE_PAUSE_JOB_TYPE = 'discover-source-pause' as const;

/** The book checks stop on their own, apart from every source. */
export const CHECKS_STOP = DISCOVER_CHECKS_STOP;

/** A stop still running: until when, why (a stable code), and the site's own message for logs. */
export interface SourceStop {
  until: string;
  code: DiscoverStopCode;
  detail: string | null;
}

export type SiteStopError = DiscoverChallengeError | DiscoverThrottledError;

function stopCode(err: SiteStopError): DiscoverStopCode {
  return err instanceof DiscoverChallengeError ? 'challenge' : 'throttled';
}

/**
 * Sources (and the book checks) a site stopped with a bot check or lasting refusals. Each stop is a row, so it
 * survives a restart and shows on the Jobs page as paused until it runs out.
 */
@Injectable()
export class DiscoverSourceStops {
  constructor(
    private readonly repo: DiscoverSourceStopsRepository,
    private readonly changes: JobChangesService,
  ) {}

  /** The stop still running for one source, if any. */
  async active(source: DiscoverStoppable, now: number): Promise<SourceStop | null> {
    return (await this.all(now)).get(source) ?? null;
  }

  /** Every stop still running, by source, in one read. */
  async all(now: number): Promise<Map<DiscoverStoppable, SourceStop>> {
    const rows = await this.repo.active(new Date(now));
    return new Map(rows.map((row) => [row.source, { until: row.until.toISOString(), code: row.code, detail: row.detail }]));
  }

  /**
   * Stops a source after its site served a challenge or kept throttling: for a day by default, counted from `now`.
   * A daily job passes its own start and less than a day, so the next day's run is not skipped too.
   */
  async stop(source: DiscoverStoppable, err: SiteStopError, now: number, forMs = DAY, runId: number | null = null): Promise<void> {
    await this.repo.insert({ source, code: stopCode(err), detail: err.message, stoppedAt: new Date(now), until: new Date(now + forMs), runId });
    this.changes.notify({ type: DISCOVER_SOURCE_PAUSE_JOB_TYPE, ownerId: null, state: true });
  }
}
