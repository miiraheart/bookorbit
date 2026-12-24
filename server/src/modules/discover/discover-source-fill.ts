import type { DiscoverRefreshStatus, DiscoverSourceFill, DiscoverSourceKey } from '@bookorbit/types';

import { SLOW_SOURCE_KEYS } from './discover-sources';

interface FeedTimes {
  lastAttemptAt: Date | null;
  lastError: string | null;
}

/**
 * Where the newest pass stands with one source, for its row in Settings. Null when that pass does not read the
 * source: it is off, or it belongs to the other slot (nooSFere and Livraddict are read only in the slow pass).
 */
export function sourceFill(
  key: DiscoverSourceKey,
  enabled: boolean,
  pass: DiscoverRefreshStatus | null,
  feeds: readonly FeedTimes[],
): DiscoverSourceFill | null {
  if (!pass?.startedAt || !enabled) return null;
  if ((pass.kind === 'slow') !== SLOW_SOURCE_KEYS.has(key)) return null;
  if (pass.currentSource === key)
    return pass.running ? { state: 'reading', error: null } : { state: 'failed', error: pass.stopReason ?? pass.errorCode };
  if (pass.doneSources.includes(key)) {
    const since = Date.parse(pass.startedAt);
    const failed = feeds.find((feed) => feed.lastError && feed.lastAttemptAt && feed.lastAttemptAt.getTime() >= since);
    return failed ? { state: 'failed', error: failed.lastError } : { state: 'done', error: null };
  }
  if (pass.running) return { state: 'waiting', error: null };
  // An ended pass that never reached the source: a stop cut it short, or this night does not read it.
  return pass.errorCode ? { state: 'not-reached', error: null } : null;
}
