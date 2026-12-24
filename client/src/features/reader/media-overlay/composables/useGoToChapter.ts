import type { FoliateMediaOverlay, FoliateMediaOverlayFilter, FoliateRenderer, FoliateTarget } from '@/features/reader/epub/composables/useFoliate'
import { useTtsPlayer } from '@/features/tts/composables/useTtsPlayer'
import { mediaOverlayEntriesFrom } from '../lib/media-overlay-range'
import { useMediaOverlay } from './useMediaOverlay'

export interface GoToChapterOptions {
  /** Moves the page, or refuses (undefined) and says why. It alone decides whether a chapter may be chosen while a voice plays. */
  navigate: (href: string) => unknown
  getMediaOverlay: () => FoliateMediaOverlay | null
  getRenderer: () => FoliateRenderer | null
  resolveTarget: (href: string) => FoliateTarget | null
  /** Text to speech has a session open for this book. */
  speechActive: () => boolean
  /** The spoken block at a place of the chapter laid out, or -1. */
  blockIndexForRange: (range: Range) => number
  onMoved: () => void
  onNothingFollows: () => void
}

/**
 * A chosen chapter takes the page and the voice there together, narration or text to speech; any
 * other page move leaves the voice at its sentence. A chapter it has nothing to say in gives way to
 * the next one.
 */
export function useGoToChapter(options: GoToChapterOptions) {
  const mediaOverlay = useMediaOverlay()
  const speech = useTtsPlayer()

  function chapterDocument(target: FoliateTarget): Document | undefined {
    const contents = options.getRenderer()?.getContents?.() ?? []
    return contents.find((content) => content.index === target.index)?.doc
  }

  function chapterStart(target: FoliateTarget, doc: Document): Element | null {
    const start = target.anchor?.(doc)
    return start && typeof start === 'object' && 'ownerDocument' in start ? start : null
  }

  function narrationFilter(target: FoliateTarget): FoliateMediaOverlayFilter | null {
    const doc = chapterDocument(target)
    if (!doc) return null
    const start = chapterStart(target, doc)
    return start ? mediaOverlayEntriesFrom(start) : () => true
  }

  function speechBlock(target: FoliateTarget): number | null {
    const doc = chapterDocument(target)
    if (!doc) return null
    const start = chapterStart(target, doc)
    if (!start) return 0
    const range = doc.createRange()
    range.selectNode(start)
    return Math.max(0, options.blockIndexForRange(range))
  }

  // Runs within the tap, not once the page is there: a Play, a skip or another tap made while the
  // page loads then counts from the chosen chapter.
  async function takeVoice(href: string, pageMove: Promise<unknown>): Promise<boolean | null> {
    const target = options.resolveTarget(href)
    if (!target) return false
    const once = <T>(find: (target: FoliateTarget) => T) =>
      pageMove.then(
        () => find(target),
        () => null,
      )
    if (options.speechActive()) return speech.moveWhilePaused(target.index, once(speechBlock))
    const mo = options.getMediaOverlay()
    return mediaOverlay.carryTo(mo, () => mo!.cue(target.index, once(narrationFilter), true))
  }

  /** The page move, or undefined when the reader may not leave the page now. */
  function goToChapter(href: string): Promise<unknown> | undefined {
    const going = options.navigate(href)
    if (!going) return undefined
    const pageMove = Promise.resolve(going)
    void takeVoice(href, pageMove).then((moved) => {
      if (moved) options.onMoved()
      else if (moved === null) options.onNothingFollows()
    })
    return pageMove
  }

  return { goToChapter }
}
