import { watch } from 'vue'
import type { useMediaOverlay } from '../../media-overlay/composables/useMediaOverlay'
import { narratedElementIn } from '../lib/lyrics'
import type { useReadingAids } from './useReadingAids'

/** Generated speech, which the aids follow as they follow a narrated book. */
export interface SpokenText {
  active: () => boolean
  playing: () => boolean
  /** The block being spoken, when its chapter is laid out. */
  element: () => Element | null
}

export interface VoiceLeadOptions {
  mediaOverlay: ReturnType<typeof useMediaOverlay>
  speech?: SpokenText
  /** True while she scrolled away from the narrated sentence. */
  followPaused: () => boolean
  docs: () => Document[]
  /** The book section a loaded chapter document holds, when known. */
  sectionOf: (doc: Document) => number | undefined
}

/** Which voice leads the reading aids, and what it is on. */
export function useVoiceLead(options: VoiceLeadOptions) {
  const { mediaOverlay, speech } = options

  /** The voice leads the aids while it plays and she has not scrolled away from it; otherwise what she reads leads. */
  function leads(): boolean {
    if (mediaOverlay.isActive.value) return mediaOverlay.isPlaying.value && !options.followPaused()
    return speech?.active() === true && speech.playing()
  }

  /** Paused, not stopped: a move now is a step she asked for (previous, next). */
  function paused(): boolean {
    if (mediaOverlay.isActive.value) return !mediaOverlay.isPlaying.value
    return speech?.active() === true && !speech.playing()
  }

  function current(only?: Document): Element | null {
    if (!mediaOverlay.isActive.value) {
      const spoken = speech?.active() ? speech.element() : null
      return spoken && (!only || spoken.ownerDocument === only) ? spoken : null
    }
    for (const doc of only ? [only] : options.docs()) {
      const el = narratedElementIn(doc, mediaOverlay.currentFragment.value, {
        docSection: options.sectionOf(doc),
        section: mediaOverlay.currentSectionIndex.value,
      })
      if (el) return el
    }
    return null
  }

  // A sentence in a chapter still loading: the aids go there once it loads, instead of being cleared.
  let waiting: ((loaded: Document) => void) | null = null

  /** Keeps the aids on the voice; a sentence stepped to while it is paused moves them too. */
  function connect(aids: Pick<ReturnType<typeof useReadingAids>, 'onSentence' | 'showSentence'>) {
    // `loaded` is a chapter that just loaded: the renderer lists it among its contents only after that.
    function onMoved(loaded?: Document) {
      const el = current(loaded)
      waiting = el === null && mediaOverlay.isActive.value && mediaOverlay.currentFragment.value !== null ? onMoved : null
      if (waiting) return
      if (leads()) aids.onSentence(el)
      else if (paused()) aids.showSentence(el)
    }
    // One frame however many sentences pass before it runs: a hidden tab runs no frames until it returns.
    let moveQueued = false
    const moveSoon = () => {
      if (moveQueued) return
      moveQueued = true
      requestAnimationFrame(() => {
        moveQueued = false
        onMoved()
      })
    }
    watch(mediaOverlay.currentFragment, moveSoon)
    if (speech) watch(speech.element, moveSoon)
    watch([options.followPaused, mediaOverlay.isPlaying, () => speech?.playing()], () => {
      if (leads()) aids.onSentence(current())
    })
    watch(
      () => mediaOverlay.isActive.value || speech?.active() === true,
      (active) => {
        if (!active) aids.onSentence(null)
      },
    )
  }

  function chapterLoaded(doc: Document) {
    waiting?.(doc)
  }

  return { leads, current, connect, chapterLoaded }
}
