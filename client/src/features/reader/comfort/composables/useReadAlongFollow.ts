import { ref } from 'vue'
import type { ReadAlongFollowPosition } from '@bookorbit/types'
import { followOffset, sameLine } from '../lib/follow'
import { READ_ALONG_SENTENCE_CLASS } from '../lib/narration-highlight'

/** The parts of foliate's paginator the follower drives. */
export interface FollowRenderer {
  scrolled?: boolean
  /** `scrollLeft` in a scrolled vertical book, which `scrollToOffset` cannot move. */
  scrollProp?: string
  start?: number
  size?: number
  viewSize?: number
  getContents?: () => { index: number; doc: Document }[]
  scrollToOffset?: (offset: number, smooth?: boolean) => boolean
  /** Shows an element the way the page does for its own anchors: where the follower cannot centre. */
  scrollToAnchor?: (anchor: Element) => unknown
  /** The paginator element; in a scrolled view its scrolling area covers it from the top. */
  getBoundingClientRect?: () => DOMRect
}

export interface FollowView {
  renderer?: FollowRenderer
  mediaOverlayFollower?: MediaOverlayFollower | null
}

/** Installed on the foliate view, which asks it before moving to a narrated sentence. */
export interface MediaOverlayFollower {
  keepsPlace: (sectionIndex: number) => boolean
  follow: (el: Element | null, navigated: boolean) => void
}

export interface ReadAlongFollowOptions {
  /** True while read-along plays in a scrolled view, where the sentence can be held in place. */
  active: () => boolean
  position: () => ReadAlongFollowPosition
  /** Reopens the narrated sentence when the reader scrolled out of its chapter. */
  reopenCurrent: () => Promise<Element | null>
  reducedMotion?: () => boolean
}

const SCROLL_INPUTS = ['wheel', 'touchmove'] as const
/** How long a smooth centring may take before the view should have reached its target. */
const SMOOTH_SCROLL_MS = 1200
const INSTANT_SCROLL_MS = 150
const SCROLL_TOLERANCE_PX = 2

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function useReadAlongFollow(options: ReadAlongFollowOptions) {
  const paused = ref(false)
  let view: FollowView | null = null
  let lastSentence: Element | null = null
  let centred: { doc: Document; sentence: Element | null; top: number } | null = null
  let ownScroll: { from: number; target: number; until: number } | null = null
  let resumeRun = 0
  const listened = new WeakSet<EventTarget>()

  /** The view the follower can hold a sentence in: scrolled, and scrolling down the page. */
  function renderer(): FollowRenderer | null {
    const r = view?.renderer
    return r?.scrolled && r.scrollProp !== 'scrollLeft' ? r : null
  }

  /** Where the chapter starts in the scrolling area: below the view's top padding. */
  function chapterTop(el: Element, r: FollowRenderer): number {
    const frame = el.ownerDocument.defaultView?.frameElement
    const area = r.getBoundingClientRect?.()
    if (!frame || !area) return 0
    return frame.getBoundingClientRect().top - area.top + (r.start ?? 0)
  }

  function centre(el: Element, smooth: boolean) {
    const r = renderer()
    if (!r?.scrollToOffset || !el.isConnected) return
    const rect = el.getBoundingClientRect()
    centred = { doc: el.ownerDocument, sentence: el.closest(`.${READ_ALONG_SENTENCE_CLASS}`), top: rect.top }
    const top = chapterTop(el, r) + rect.top
    const offset = followOffset({ top, height: rect.height, viewport: r.size ?? 0, content: r.viewSize ?? 0 }, options.position())
    const animated = smooth && !(options.reducedMotion ?? prefersReducedMotion)()
    ownScroll = { from: r.start ?? 0, target: offset, until: performance.now() + (animated ? SMOOTH_SCROLL_MS : INSTANT_SCROLL_MS) }
    r.scrollToOffset(offset, animated)
  }

  /** A word on the line already held in place needs no scroll; a new sentence or line does. */
  function needsCentre(el: Element): boolean {
    if (!centred || centred.doc !== el.ownerDocument) return true
    if (el.closest(`.${READ_ALONG_SENTENCE_CLASS}`) !== centred.sentence) return true
    return !sameLine(el.getBoundingClientRect().top, centred.top)
  }

  const follower: MediaOverlayFollower = {
    keepsPlace(sectionIndex) {
      if (!options.active()) return false
      if (paused.value) return true
      return (
        renderer()
          ?.getContents?.()
          .some((content) => content.index === sectionIndex) ?? false
      )
    },
    follow(el, navigated) {
      // Null means the narrated item is in a chapter not laid out here: the old element is stale.
      lastSentence = el
      if (!el || paused.value || !options.active()) return
      if (navigated || needsCentre(el)) centre(el, !navigated)
    },
  }

  function handleUserScroll() {
    if (options.active() && !paused.value) paused.value = true
  }

  /**
   * Called on every relocation. Foliate reports a scroll that settled as `scroll` (its own anchoring
   * and navigation carry other reasons). One that did not settle where the follower last put the view
   * is the reader's own (scrollbar, keys, a trackpad), whatever input caused it.
   */
  function onRelocate(reason: string | undefined) {
    const r = renderer()
    if (reason !== 'scroll' || !r || !options.active() || paused.value) return
    if (!isOwnScroll(r.start ?? 0)) handleUserScroll()
  }

  /**
   * At the follower's target, or still on the way there while a smooth centring may run. Anywhere
   * else, even inside that time, the reader moved the view.
   */
  function isOwnScroll(position: number): boolean {
    if (!ownScroll) return false
    if (Math.abs(position - ownScroll.target) <= SCROLL_TOLERANCE_PX) return true
    if (performance.now() >= ownScroll.until) return false
    const low = Math.min(ownScroll.from, ownScroll.target) - SCROLL_TOLERANCE_PX
    const high = Math.max(ownScroll.from, ownScroll.target) + SCROLL_TOLERANCE_PX
    return position >= low && position <= high
  }

  /** Watches a chapter document or the view itself for the reader's own scrolling. */
  function listen(target: EventTarget | null) {
    if (!target || listened.has(target)) return
    listened.add(target)
    for (const type of SCROLL_INPUTS) target.addEventListener(type, handleUserScroll, { passive: true })
  }

  function install(next: FollowView | null) {
    if (view && view !== next) view.mediaOverlayFollower = null
    view = next
    if (!next) return
    next.mediaOverlayFollower = follower
    listen(next as unknown as EventTarget)
  }

  /**
   * The last narrated sentence, while its chapter is still laid out. An element of a chapter the page
   * left stays connected to its own document, so `isConnected` alone cannot tell.
   */
  function shownSentence(): Element | null {
    if (!lastSentence?.isConnected) return null
    const contents = view?.renderer?.getContents?.()
    if (contents && !contents.some((content) => content.doc === lastSentence?.ownerDocument)) return null
    return lastSentence
  }

  async function resume() {
    const run = ++resumeRun
    paused.value = false
    let el = shownSentence()
    if (!el) {
      el = await options.reopenCurrent()
      // While the chapter opened, the reader scrolled away again, or narration stopped or moved on.
      if (run !== resumeRun || paused.value || !options.active()) return
    }
    if (el) {
      lastSentence = el
      // A vertical chapter cannot be held at a height: the page shows the sentence instead.
      if (renderer()) centre(el, false)
      else void view?.renderer?.scrollToAnchor?.(el)
    }
  }

  /** Centres the last narrated sentence again, after the layout around it changed. */
  function recentre() {
    const el = shownSentence()
    if (paused.value || !options.active() || !el) return
    centre(el, false)
  }

  /** Follows again from the next narrated item, forgetting a centring the reader interrupted. */
  function release() {
    paused.value = false
    ownScroll = null
  }

  /** Stops following, as a scroll by hand does. */
  function hold() {
    if (options.active()) paused.value = true
  }

  function reset() {
    resumeRun++
    paused.value = false
    lastSentence = null
    centred = null
    ownScroll = null
  }

  return { paused, follower, install, listen, resume, release, hold, recentre, reset, handleUserScroll, onRelocate }
}
