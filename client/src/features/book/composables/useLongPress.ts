import { onBeforeUnmount } from 'vue'

const DEFAULT_DELAY_MS = 450
const MOVE_TOLERANCE_PX = 10
/** A browser that fires a click after a hold does so at once; a later one is a new tap. */
const CLICK_GRACE_MS = 400

/**
 * Calls `onLongPress` when a touch is held still. Mouse and pen are ignored: they have hover. The
 * click a browser may still fire after the hold is reported by `consumeClick`, so it is not also
 * taken as a tap. A part with a hold of its own, marked `data-long-press-tip`, keeps it: only that click is swallowed.
 */
export function useLongPress(onLongPress: () => void, delayMs = DEFAULT_DELAY_MS) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let origin: { x: number; y: number } | null = null
  let held = false
  let swallowUntil = 0
  let pressedByTouch = false

  function cancel() {
    if (timer !== null) clearTimeout(timer)
    timer = null
    origin = null
  }

  function onPointerDown(event: PointerEvent) {
    held = false
    swallowUntil = 0
    pressedByTouch = event.pointerType === 'touch'
    if (!pressedByTouch) return
    cancel()
    const onTip = event.target instanceof Element && event.target.closest('[data-long-press-tip]') !== null
    origin = { x: event.clientX, y: event.clientY }
    timer = setTimeout(() => {
      timer = null
      origin = null
      held = true
      if (!onTip) onLongPress()
    }, delayMs)
  }

  function onPointerMove(event: PointerEvent) {
    if (!origin) return
    if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > MOVE_TOLERANCE_PX) cancel()
  }

  function onPointerUp() {
    cancel()
    if (held) swallowUntil = Date.now() + CLICK_GRACE_MS
    held = false
  }

  /** The browser took the touch over (a scroll, a system gesture): no click follows. */
  function onPointerCancel() {
    cancel()
    held = false
  }

  function consumeClick(): boolean {
    const swallowed = Date.now() < swallowUntil
    swallowUntil = 0
    return swallowed
  }

  /**
   * The menu Android opens on a held image would cover what the hold reveals. A mouse keeps the browser's menu,
   * and so do links, where it is what offers "Open link in new tab".
   */
  function onContextMenu(event: MouseEvent) {
    if (!pressedByTouch) return
    const target = event.target
    if (target instanceof Element && target.closest('a[href]')) return
    event.preventDefault()
  }

  onBeforeUnmount(cancel)

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onContextMenu, consumeClick }
}
