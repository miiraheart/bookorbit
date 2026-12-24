import {
  DISCOVER_SHELF_SOURCES,
  DISCOVER_SLOW_SOURCE_KEYS,
  type DiscoverFillProgress,
  type DiscoverShelfKey,
  type DiscoverSourceKey,
} from '@bookorbit/types'

/** Whether a pass of this kind reads the source: the slow pass reads only the slow sites, the others everything else. */
function readsSource(fill: DiscoverFillProgress, source: DiscoverSourceKey): boolean {
  return (fill.kind === 'slow') === DISCOVER_SLOW_SOURCE_KEYS.includes(source)
}

/** A shelf is filling while the running pass still has one of its sources ahead or in hand. Personal shelves never are. */
export function shelfFilling(shelf: DiscoverShelfKey, fill: DiscoverFillProgress | null | undefined): boolean {
  if (!fill?.running) return false
  const sources = DISCOVER_SHELF_SOURCES[shelf] ?? []
  return sources.some((source) => readsSource(fill, source) && !fill.doneSources.includes(source))
}

/** Feeds read so far against the plan, never above it. */
export function fillCounts(fill: DiscoverFillProgress): { done: number; total: number } {
  const done = fill.feedsOk + fill.feedsFailed
  return { done, total: Math.max(fill.feedsPlanned, done) }
}

/** A pass that ended with an error code was cut short; a completed one carries none. */
export function stoppedEarly(fill: DiscoverFillProgress | null | undefined): boolean {
  return !!fill && !fill.running && fill.errorCode !== null
}

/** The later of two reads of the pass: a newer run wins, and for the same run the first (the admin's own poll). */
export function newerFill(polled: DiscoverFillProgress | null, loaded: DiscoverFillProgress | null): DiscoverFillProgress | null {
  if (!polled || !loaded) return polled ?? loaded
  return (loaded.runId ?? -1) > (polled.runId ?? -1) ? loaded : polled
}
