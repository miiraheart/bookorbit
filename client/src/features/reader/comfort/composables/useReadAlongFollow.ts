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
/** Longer than foliate's 250 ms wait before it reports a settled scroll, so a drag is judged first. */
const LET_GO_SETTLE_MS = 300
/** A hold whose release never arrived (the pointer left the window) ends on its own. */
const HOLD_MAX_MS = 10_000

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function useReadAlongFollow(options: ReadAlongFollowOptions) {
  const paused = ref(false)
  let view: FollowView | null = null
  let lastSentence: Element | null = null
  let centred: { doc: Document; sentence: Element | null; top: number } | null = null
  let ownScroll: { from: number; target: number; until: number } | null = null
  let held = false
  /** Narration went on to another chapter during a press: it opens once the reader let go. */
  let chapterWaits = false
  let settling: ReturnType<typeof setTimeout> | null = null
  let holdLimit: ReturnType<typeof setTimeout> | null = null
  let hostListeners: AbortController | null = null
  let holdListeners: AbortController | null = null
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
      const r = renderer()
      if (!r) return false
      if (r.getContents?.().some((content) => content.index === sectionIndex)) return true
      if (!held && !settling) return false
      chapterWaits = true
      return true
    },
    follow(el, navigated) {
      // Null means the narrated item is in a chapter not laid out here: the old element is stale.
      lastSentence = el
      if (!el || paused.value || !options.active() || held || settling) return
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

  /**
   * A press on the view itself, not inside a chapter document, may be the reader taking hold of the
   * scroll area (its scrollbar sits in foliate's closed shadow root, so only the host sees the press),
   * or a tap in a margin. From then on only the centring's target counts as the follower's: a drag
   * stops the centring on the way, a tap lets it reach its target. While the press lasts, and until a
   * drag had time to settle, no new centring moves the view under the reader's hand.
   */
  function handleGrab(event: Event) {
    if ((event as MouseEvent).button > 0) return
    if (ownScroll) ownScroll.until = 0
    if (held) return
    held = true
    holdListeners = new AbortController()
    for (const type of ['pointerup', 'pointercancel'] as const) {
      window.addEventListener(type, handleLetGo, { capture: true, signal: holdListeners.signal })
    }
    // A release the page never got: the button is up on the next move, or the window lost the pointer.
    window.addEventListener('pointermove', handleHeldMove, { capture: true, signal: holdListeners.signal })
    window.addEventListener('blur', handleLetGo, { signal: holdListeners.signal })
    holdLimit = setTimeout(handleLetGo, HOLD_MAX_MS)
  }

  function endHold() {
    held = false
    holdListeners?.abort()
    holdListeners = null
    if (holdLimit) clearTimeout(holdLimit)
    holdLimit = null
  }

  function handleHeldMove(event: Event) {
    if (!((event as MouseEvent).buttons & 1)) handleLetGo()
  }

  function handleLetGo() {
    endHold()
    waitForStill()
  }

  /** Waits until the view stood still for a whole wait: a scroll may run on after the release. */
  function waitForStill() {
    if (settling) clearTimeout(settling)
    const position = view?.renderer?.start
    settling = setTimeout(() => {
      if (!paused.value && view?.renderer?.start !== position) waitForStill()
      else void handleSettled()
    }, LET_GO_SETTLE_MS)
  }

  /** The sentence narrated during the press is centred once a drag would have paused following. */
  async function handleSettled() {
    settling = null
    const reopen = chapterWaits
    chapterWaits = false
    if (paused.value || !options.active()) return
    if (!reopen) {
      if (lastSentence?.isConnected && needsCentre(lastSentence)) centre(lastSentence, true)
      return
    }
    const shown = view
    const el = await options.reopenCurrent()
    if (!el || view !== shown || paused.value || !options.active() || held || settling) return
    lastSentence = el
    centre(el, false)
  }

  function forgetHold() {
    endHold()
    if (settling) clearTimeout(settling)
    settling = null
    chapterWaits = false
  }

  function install(next: FollowView | null) {
    if (view && view !== next) view.mediaOverlayFollower = null
    hostListeners?.abort()
    hostListeners = null
    forgetHold()
    view = next
    if (!next) return
    next.mediaOverlayFollower = follower
    const host = next as unknown as EventTarget
    listen(host)
    hostListeners = new AbortController()
    host.addEventListener('pointerdown', handleGrab, { signal: hostListeners.signal })
  }

  async function resume() {
    paused.value = false
    let el = lastSentence?.isConnected ? lastSentence : null
    if (!el) el = await options.reopenCurrent()
    if (el) {
      lastSentence = el
      centre(el, false)
    }
  }

  /** Centres the last narrated sentence again, after the layout around it changed. */
  function recentre() {
    if (paused.value || !options.active() || !lastSentence?.isConnected) return
    centre(lastSentence, false)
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
    forgetHold()
    paused.value = false
    lastSentence = null
    centred = null
    ownScroll = null
  }

  return { paused, follower, install, listen, resume, release, hold, recentre, reset, handleUserScroll, onRelocate }
}
