import type { DiscoverSourceKey } from '@bookorbit/types';

import type { SourceCache } from './discover-noosfere-feeds';

const DAY = 24 * 60 * 60 * 1000;

/** A source a site stopped with a challenge or throttle: not asked again until `until`. */
export interface SourceStop {
  until: string;
  reason: string;
}

export const sourceStopKey = (source: DiscoverSourceKey) => `stop:${source}`;

function isStop(value: unknown): value is SourceStop {
  const stop = value as Partial<SourceStop> | null;
  return typeof stop?.until === 'string' && typeof stop.reason === 'string';
}

/** The stop still running for a source, if any. */
export async function sourceStop(cache: SourceCache, source: DiscoverSourceKey, now: number): Promise<SourceStop | null> {
  const stop = (await cache.sources([sourceStopKey(source)])).get(sourceStopKey(source));
  return isStop(stop) && Date.parse(stop.until) > now ? stop : null;
}

/** Stops a source for a day after its site served a challenge or kept throttling. */
export async function stopSource(cache: SourceCache, source: DiscoverSourceKey, now: number, reason: string): Promise<void> {
  await cache.saveSource(sourceStopKey(source), { until: new Date(now + DAY).toISOString(), reason }, new Date(now));
}
