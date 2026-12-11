import { ref } from 'vue'
import type { ReadAlongFollowPosition } from '@bookorbit/types'
import { followOffset } from '../lib/follow'

/** The parts of foliate's paginator the follower drives. */
export interface FollowRenderer {
  scrolled?: boolean
  start?: number
  size?: number
  viewSize?: number
  getContents?: () => { index: number; doc: Document }[]
  scrollToOffset?: (offset: number, smooth?: boolean) => boolean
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

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function useReadAlongFollow(options: ReadAlongFollowOptions) {
  const paused = ref(false)
  let view: FollowView | null = null
  let lastSentence: Element | null = null
  const listened = new WeakSet<EventTarget>()

  function renderer(): FollowRenderer | null {
    const r = view?.renderer
    return r?.scrolled ? r : null
  }

  function centre(el: Element, smooth: boolean) {
    const r = renderer()
    if (!r?.scrollToOffset || !el.isConnected) return
    const rect = el.getBoundingClientRect()
    const offset = followOffset({ top: rect.top, height: rect.height, viewport: r.size ?? 0, content: r.viewSize ?? 0 }, options.position())
    r.scrollToOffset(offset, smooth && !(options.reducedMotion ?? prefersReducedMotion)())
  }

  const follower: MediaOverlayFollower = {
    keepsPlace(sectionIndex) {
      if (!options.active()) return false
      if (paused.value) return true
      return renderer()?.getContents?.().some((content) => content.index === sectionIndex) ?? false
    },
    follow(el, navigated) {
      if (el) lastSentence = el
      if (!el || paused.value || !options.active()) return
      centre(el, !navigated)
    },
  }

  function handleUserScroll() {
    if (options.active() && !paused.value) paused.value = true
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

  function reset() {
    paused.value = false
    lastSentence = null
  }

  return { paused, follower, install, listen, resume, recentre, reset, handleUserScroll }
}
