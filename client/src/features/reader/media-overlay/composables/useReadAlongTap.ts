import type { FoliateMediaOverlay, FoliateMediaOverlayItem, FoliateRenderer } from '@/features/reader/epub/composables/useFoliate'
import { sectionOfDocument } from '@/features/reader/epub/lib/section-of-document'
import { mediaOverlaySentenceTouching } from '../lib/media-overlay-range'
import { readAlongMayTakeTap, textTapRange } from '../lib/read-along-tap'
import { useMediaOverlay } from './useMediaOverlay'

/** A tap right after the selection popup closed only closed it. */
const POPUP_CLOSE_MS = 700
/** What still counts as a tap on the layer laid over the page while narration plays. */
const LAYER_TAP_MOVEMENT_PX = 10
const LAYER_TAP_MS = 500

export interface ReadAlongTap {
  sectionIndex: number
  filter: (item: FoliateMediaOverlayItem, index: number, items: FoliateMediaOverlayItem[]) => boolean
  /** The player's command count at the tap: a command pressed since then drops the tap. */
  mark: number
  /** Which tap this is: a later tap drops it. */
  generation: number
}

export interface ReadAlongTapOptions {
  getMediaOverlay: () => FoliateMediaOverlay | null
  getRenderer: () => FoliateRenderer | null
  lyricsOpen: () => boolean
  /** Runs when narration moves to a tapped place; what it returns undoes it if the move failed. */
  onMove: () => () => void
}

/**
 * A tap on the text moves the open read-along session to the tapped sentence, playing. A tap on
 * empty space, a link, a selection or unnarrated text keeps doing what it did.
 */
export function useReadAlongTap(options: ReadAlongTapOptions) {
  const mediaOverlay = useMediaOverlay()
  let popupClosedAt = -Infinity
  let scrolledAt = -Infinity
  let layerDown: { x: number; y: number; at: number } | null = null
  let taps = 0
  const watched = new WeakSet<object>()

  function onScroll() {
    scrolledAt = performance.now()
  }

  function watchScroll() {
    const renderer = options.getRenderer() as (FoliateRenderer & EventTarget) | null
    if (!renderer?.addEventListener || watched.has(renderer)) return
    watched.add(renderer)
    renderer.addEventListener('scroll', onScroll, { passive: true })
  }

  /** Called when a touch or a click starts on the page, before the selection popup closes. */
  function noteSelectionInteraction(popupOpen: boolean) {
    if (popupOpen) popupClosedAt = performance.now()
  }

  function contents(): { index: number; doc: Document }[] {
    return (options.getRenderer()?.getContents?.() ?? []).flatMap((content) => (content.doc ? [{ index: content.index, doc: content.doc }] : []))
  }

  function capture(doc: Document, x: number, y: number, viewportY: number): ReadAlongTap | null {
    watchScroll()
    const now = performance.now()
    const selection = doc.defaultView?.getSelection?.()
    const mayTake = readAlongMayTakeTap({
      sessionOpen: mediaOverlay.isActive.value,
      lyricsOpen: options.lyricsOpen(),
      hasSelection: !!selection && !selection.isCollapsed,
      closedSelectionPopup: now - popupClosedAt < POPUP_CLOSE_MS,
      viewportY,
      viewportHeight: window.innerHeight,
      sinceScrollMs: now - scrolledAt,
    })
    if (!mayTake) return null
    const sectionIndex = sectionOfDocument(options.getRenderer()?.getContents?.(), doc)
    if (sectionIndex === null) return null
    const range = textTapRange(doc, x, y)
    if (!range) return null
    // Still inside the tap: a phone only lets audio play later if it was unlocked from one.
    options.getMediaOverlay()?.unlock()
    return { sectionIndex, filter: mediaOverlaySentenceTouching(range), mark: mediaOverlay.transportMark(), generation: ++taps }
  }

  function superseded(tap: ReadAlongTap): boolean {
    return tap.mark !== mediaOverlay.transportMark() || tap.generation !== taps
  }

  /** True when the tap moved narration, or a player command or a later tap made since dropped it. */
  async function take(tap: ReadAlongTap): Promise<boolean> {
    const mo = options.getMediaOverlay()
    if (!mo) return false
    if (superseded(tap)) return true
    const narrated = await mo.narrates(tap.sectionIndex, tap.filter)
    if (superseded(tap)) return true
    if (!narrated) return false
    const undo = options.onMove()
    const moving = mediaOverlay.moveTo(() => mo.start(tap.sectionIndex, tap.filter))
    if (!moving) {
      undo()
      return false
    }
    if (!(await moving)) undo()
    return true
  }

  // The chapter document under a point of the window, and the point in its own coordinates (a fixed
  // layout page is scaled with a transform).
  function documentAt(x: number, y: number): { doc: Document; x: number; y: number } | null {
    for (const { doc } of contents()) {
      const frame = doc.defaultView?.frameElement as HTMLElement | null
      if (!frame) continue
      const rect = frame.getBoundingClientRect()
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue
      const scaleX = frame.offsetWidth ? rect.width / frame.offsetWidth : 1
      const scaleY = frame.offsetHeight ? rect.height / frame.offsetHeight : 1
      return { doc, x: (x - rect.left) / (scaleX || 1), y: (y - rect.top) / (scaleY || 1) }
    }
    return null
  }

  function layerPointerDown(e: PointerEvent) {
    layerDown = { x: e.clientX, y: e.clientY, at: performance.now() }
  }

  /** A short tap on the layer over the page while narration plays: true when it moved narration. */
  async function layerPointerUp(e: PointerEvent): Promise<boolean> {
    const down = layerDown
    layerDown = null
    if (!down || performance.now() - down.at > LAYER_TAP_MS) return false
    if (Math.abs(e.clientX - down.x) > LAYER_TAP_MOVEMENT_PX || Math.abs(e.clientY - down.y) > LAYER_TAP_MOVEMENT_PX) return false
    const hit = documentAt(e.clientX, e.clientY)
    const tap = hit ? capture(hit.doc, hit.x, hit.y, e.clientY) : null
    return tap ? take(tap) : false
  }

  return { capture, take, watchScroll, noteSelectionInteraction, layerPointerDown, layerPointerUp }
}
