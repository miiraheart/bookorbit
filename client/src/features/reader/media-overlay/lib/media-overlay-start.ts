import type { FoliateMediaOverlay } from '@/features/reader/epub/composables/useFoliate'

type MediaOverlayItem = { text: string }
type MediaOverlayFilter = (item: MediaOverlayItem, index: number, items: MediaOverlayItem[]) => boolean

export async function startMediaOverlayWithFallback(
  mediaOverlay: FoliateMediaOverlay,
  sectionIndex: number,
  filter: MediaOverlayFilter | null,
  shouldFallback: () => boolean,
): Promise<boolean> {
  const found = await mediaOverlay.start(sectionIndex, filter ?? undefined)
  if (found || !filter || !shouldFallback()) return found
  return mediaOverlay.start(sectionIndex)
}

export interface NarrationStartOutcome {
  /** The start found a place to play. */
  started: boolean
  /** A session was already running before this start. */
  continuing: boolean
  /** No newer start replaced this one. */
  current: boolean
  /** The session is still open. */
  active: boolean
  /** The start failed to load the narration (it stays paused and can be retried). */
  failed: boolean
}

/** True when a start opened a session and found no narration at all: that session is closed. */
export function nothingToNarrate(outcome: NarrationStartOutcome): boolean {
  return !outcome.started && !outcome.continuing && outcome.current && outcome.active && !outcome.failed
}
