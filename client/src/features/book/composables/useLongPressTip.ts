import { onScopeDispose, ref } from 'vue'

const LONG_PRESS_MS = 450
const TOUCH_TIP_MS = 2500

/** A tooltip a finger can open: held for a moment it shows, then hides on its own. A mouse uses hover. */
export function useLongPressTip() {
  const open = ref(false)
  let pressTimer: ReturnType<typeof setTimeout> | null = null
  let closeTimer: ReturnType<typeof setTimeout> | null = null

  function clearTimers() {
    if (pressTimer) clearTimeout(pressTimer)
    if (closeTimer) clearTimeout(closeTimer)
    pressTimer = null
    closeTimer = null
  }

  function press(event: Pick<PointerEvent, 'pointerType'>) {
    if (event.pointerType === 'mouse') return
    clearTimers()
    pressTimer = setTimeout(() => {
      open.value = true
      closeTimer = setTimeout(() => (open.value = false), TOUCH_TIP_MS)
    }, LONG_PRESS_MS)
  }

  function release() {
    if (pressTimer) clearTimeout(pressTimer)
    pressTimer = null
  }

  onScopeDispose(clearTimers)

  return { open, press, release }
}
