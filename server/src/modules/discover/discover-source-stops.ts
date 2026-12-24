import type { DiscoverSourceKey } from '@bookorbit/types';

import type { SourceCache } from './discover-noosfere-feeds';

const DAY = 24 * 60 * 60 * 1000;

/** A source a site stopped with a challenge or throttle: not asked again until `until`. */
export interface SourceStop {
  until: string;
  reason: string;
}

/** The book checks stop on their own, apart from every source. */
export const CHECKS_STOP = 'checks';

type Stoppable = DiscoverSourceKey | typeof CHECKS_STOP;

export const sourceStopKey = (source: Stoppable) => `stop:${source}`;

function isStop(value: unknown): value is SourceStop {
  const stop = value as Partial<SourceStop> | null;
  return typeof stop?.until === 'string' && typeof stop.reason === 'string';
}

/** The stop still running for a source, if any. */
export async function sourceStop(cache: SourceCache, source: Stoppable, now: number): Promise<SourceStop | null> {
  const stop = (await cache.sources([sourceStopKey(source)])).get(sourceStopKey(source));
  return isStop(stop) && Date.parse(stop.until) > now ? stop : null;
}

/**
 * Stops a source after its site served a challenge or kept throttling: for a day by default, counted from `now`.
 * A daily job passes its own start and less than a day, so the next day's run is not skipped too.
 */
export async function stopSource(cache: SourceCache, source: Stoppable, now: number, reason: string, forMs = DAY): Promise<void> {
  await cache.saveSource(sourceStopKey(source), { until: new Date(now + forMs).toISOString(), reason }, new Date(now));
}
