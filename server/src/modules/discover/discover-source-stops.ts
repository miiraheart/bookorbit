import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { DISCOVER_CHECKS_STOP, DISCOVER_GOODREADS_PAUSE, type DiscoverStopCode, type DiscoverStoppable } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { JobChangesService } from '../jobs/job-changes.service';
import { DiscoverChallengeError, type DiscoverThrottledError } from './discover-fetcher';
import { DiscoverPace } from './discover-pace';
import { DiscoverSourceStopsRepository } from './discover-source-stops.repository';
import { DISCOVER_PAUSE_MS } from './discover-sources.config';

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

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Sources, the book checks and all of Goodreads, stopped by a site with a bot check or lasting refusals. Each stop is a
 * row, so it survives a restart and shows on the Jobs page as paused until it runs out.
 */
@Injectable()
export class DiscoverSourceStops implements OnModuleInit {
  private readonly logger = new Logger(DiscoverSourceStops.name);

  constructor(
    private readonly repo: DiscoverSourceStopsRepository,
    private readonly changes: JobChangesService,
    private readonly pace: DiscoverPace,
  ) {}

  /** A Goodreads pause still running when the server stopped holds again after the restart. */
  async onModuleInit(): Promise<void> {
    try {
      const pause = await this.active(DISCOVER_GOODREADS_PAUSE, Date.now());
      if (pause) this.pace.pause(Date.parse(pause.until));
    } catch (err) {
      this.logger.warn(
        `[discover.goodreads_pause] [fail] errorClass=${err instanceof Error ? err.constructor.name : 'Error'} error="${sanitizeLogValue(message(err))}" - running pause not restored`,
      );
    }
  }

  /**
   * Pauses every Goodreads request on the server for six hours: at once in memory, before anything is awaited, then as
   * a stop row. A failed write is logged and never undoes the pause.
   */
  async pauseGoodreads(err: SiteStopError, now: number, runId: number | null = null): Promise<void> {
    this.pace.pause(now + DISCOVER_PAUSE_MS);
    try {
      await this.stop(DISCOVER_GOODREADS_PAUSE, err, now, DISCOVER_PAUSE_MS, runId);
    } catch (writeErr) {
      this.logger.warn(
        `[discover.goodreads_pause] [fail] runId=${runId} errorClass=${writeErr instanceof Error ? writeErr.constructor.name : 'Error'} error="${sanitizeLogValue(message(writeErr))}" - pause not recorded`,
      );
    }
  }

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
