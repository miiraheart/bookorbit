import { watch, type Ref } from 'vue'

/**
 * A streamed narration's `<audio>` requests carry the session cookie, which lives as long as the
 * access token. Checked this often with a margin of twice this, the cookie is always renewed before
 * it can lapse, even mid-file; the page coming back (from sleep, offline or another tab) is checked
 * at once.
 */
export const MEDIA_SIGN_IN_CHECK_MS = 60_000
export const MEDIA_SIGN_IN_MARGIN_MS = 2 * MEDIA_SIGN_IN_CHECK_MS

/** Keeps the sign-in fresh while `active` is true. Returns the function that stops watching. */
export function keepMediaSignIn(active: Ref<boolean>, refresh: () => Promise<unknown>): () => void {
  let timer: ReturnType<typeof setInterval> | null = null
  let events: AbortController | null = null
  const check = () => void refresh().catch(() => null)
  const onVisible = () => {
    if (document.visibilityState === 'visible') check()
  }

  function begin() {
    check()
    timer = setInterval(check, MEDIA_SIGN_IN_CHECK_MS)
    events = new AbortController()
    const { signal } = events
    for (const event of ['pageshow', 'online', 'focus']) window.addEventListener(event, check, { signal })
    document.addEventListener('visibilitychange', onVisible, { signal })
  }

  function end() {
    if (timer !== null) clearInterval(timer)
    timer = null
    events?.abort()
    events = null
  }

  const stopWatching = watch(active, (on) => (on ? begin() : end()), { immediate: true })
  return () => {
    stopWatching()
    end()
  }
}
