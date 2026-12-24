import type { FoliateMediaOverlay, FoliateMediaOverlayFilter, FoliateRenderer, FoliateTarget } from '@/features/reader/epub/composables/useFoliate'
import { mediaOverlayEntriesFrom } from '../lib/media-overlay-range'
import { useMediaOverlay } from './useMediaOverlay'

export interface ChapterNarrationOptions {
  getMediaOverlay: () => FoliateMediaOverlay | null
  getRenderer: () => FoliateRenderer | null
  resolveTarget: (href: string) => FoliateTarget | null
}

/** Takes an open read-along session along to a chapter the reader chose. */
export function useChapterNarration(options: ChapterNarrationOptions) {
  const mediaOverlay = useMediaOverlay()

  /** What to look for once the page has settled; null when it did not get to the chapter. */
  function chapterFilter(target: FoliateTarget): FoliateMediaOverlayFilter | null {
    const contents = options.getRenderer()?.getContents?.() ?? []
    const doc = contents.find((content) => content.index === target.index)?.doc
    if (!doc) return null
    const start = target.anchor?.(doc)
    return start && typeof start === 'object' && 'ownerDocument' in start ? mediaOverlayEntriesFrom(start) : () => true
  }

  /**
   * Call it in the tap that sent the page to `href`, with that page move: a Play, a skip or another
   * tap made while the page loads then counts from the chosen chapter. Narration stays playing or
   * paused as it is; a chapter without narration gives way to the next one that has it.
   */
  async function follow(href: string, pageMove: Promise<unknown>): Promise<boolean> {
    const mo = options.getMediaOverlay()
    const target = options.resolveTarget(href)
    if (!mo || !target) return false
    const filter = pageMove.then(
      () => chapterFilter(target),
      () => null,
    )
    return mediaOverlay.carryTo(mo, () => mo.cue(target.index, filter, true))
  }

  return { follow }
}
