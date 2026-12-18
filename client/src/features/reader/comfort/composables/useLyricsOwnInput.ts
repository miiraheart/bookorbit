import { onMounted, onUnmounted, type Ref } from 'vue'

const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'])

/**
 * The lyrics view's own keyboard and scrollbar: it takes focus as it opens, and any way she moves
 * it herself (keys, a scrollbar, including one laid over the text) pauses following the voice.
 */
export function useLyricsOwnInput(scroller: Ref<HTMLElement | null>, followPaused: Ref<boolean>) {
  /** A press on the scroller itself, not on a line: a scrollbar, including one laid over the text. */
  let pressingScroller = false

  function pauseFollow() {
    if (!followPaused.value) followPaused.value = true
  }

  /** True when the key was a scroll key, which the view keeps for itself. */
  function onScrollKey(event: KeyboardEvent): boolean {
    if (!SCROLL_KEYS.has(event.key)) return false
    // The view scrolls itself. Space is not one of them: it plays and pauses, as everywhere in the reader.
    event.stopPropagation()
    pauseFollow()
    return true
  }

  function onPointerDown(event: PointerEvent) {
    const el = scroller.value
    if (!el) return
    if (event.clientX - el.getBoundingClientRect().left >= el.clientWidth) pauseFollow()
    pressingScroller = event.target === el
  }

  function onPointerUp() {
    pressingScroller = false
  }

  /** The view moving while the scroller itself is held is her dragging its scrollbar. */
  function onScroll() {
    if (pressingScroller) pauseFollow()
  }

  onMounted(() => {
    // The view takes the keyboard as it opens, so the scroll keys move it rather than the book page under it,
    // unless she already put focus on something else while narration was starting.
    const focused = document.activeElement
    if (!focused || focused === document.body || focused.closest('[data-opens-lyrics]')) scroller.value?.focus({ preventScroll: true })
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
  })
  onUnmounted(() => {
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerUp)
  })

  return { pauseFollow, onScrollKey, onPointerDown, onScroll }
}
