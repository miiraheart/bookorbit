import { watch, type Ref } from 'vue'
import { isPageVisible } from '@/lib/page-visibility'

/**
 * A streamed narration's `<audio>` requests carry the session cookie, which lives as long as the
 * access token. Checked this often with a margin of twice this, the cookie is always renewed before
 * it can lapse, even mid-file; the page coming back (from sleep, offline or another tab) is checked
 * at once.
 */
export const MEDIA_SIGN_IN_CHECK_MS = 60_000
export const MEDIA_SIGN_IN_MARGIN_MS = 2 * MEDIA_SIGN_IN_CHECK_MS

/**
 * Keeps the sign-in fresh while `open` is true, and only while the page is on screen or `playing`
 * is true: narration playing with the screen off stays signed in, a hidden page with nothing playing
 * lets the session idle out as the rest of the app does. Returns the function that stops watching.
 */
export function keepMediaSignIn(open: Ref<boolean>, refresh: () => Promise<unknown>, playing?: Ref<boolean>): () => void {
  let timer: ReturnType<typeof setInterval> | null = null
  let events: AbortController | null = null
  const check = () => {
    if (!isPageVisible() && !playing?.value) return
    void refresh().catch(() => null)
  }

  function begin() {
    check()
    timer = setInterval(check, MEDIA_SIGN_IN_CHECK_MS)
    events = new AbortController()
    const { signal } = events
    for (const event of ['pageshow', 'online', 'focus']) window.addEventListener(event, check, { signal })
    document.addEventListener('visibilitychange', check, { signal })
  }

  function end() {
    if (timer !== null) clearInterval(timer)
    timer = null
    events?.abort()
    events = null
  }

  const stopWatching = watch(open, (on) => (on ? begin() : end()), { immediate: true })
  return () => {
    stopWatching()
    end()
  }
}
