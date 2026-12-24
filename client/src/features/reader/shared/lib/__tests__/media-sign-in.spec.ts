import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { MEDIA_SIGN_IN_CHECK_MS, keepMediaSignIn } from '../media-sign-in'

describe('keepMediaSignIn', () => {
  let visibility: DocumentVisibilityState = 'visible'

  beforeEach(() => {
    vi.useFakeTimers()
    visibility = 'visible'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('checks the sign-in every minute while narration is open, and when the page comes back', async () => {
    const active = ref(false)
    const refresh = vi.fn<() => Promise<unknown>>(async () => null)
    const stop = keepMediaSignIn(active, refresh)
    vi.advanceTimersByTime(MEDIA_SIGN_IN_CHECK_MS * 2)
    expect(refresh).not.toHaveBeenCalled()

    active.value = true
    await nextTick()
    expect(refresh).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(MEDIA_SIGN_IN_CHECK_MS)
    expect(refresh).toHaveBeenCalledTimes(2)
    for (const event of ['pageshow', 'online', 'focus']) window.dispatchEvent(new Event(event))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(refresh).toHaveBeenCalledTimes(6)

    active.value = false
    await nextTick()
    vi.advanceTimersByTime(MEDIA_SIGN_IN_CHECK_MS * 3)
    window.dispatchEvent(new Event('focus'))
    expect(refresh).toHaveBeenCalledTimes(6)
    stop()
  })

  it('lets a hidden page with nothing playing idle out, and checks again once it is on screen', async () => {
    const refresh = vi.fn<() => Promise<unknown>>(async () => null)
    visibility = 'hidden'
    const stop = keepMediaSignIn(ref(true), refresh, ref(false))
    vi.advanceTimersByTime(MEDIA_SIGN_IN_CHECK_MS * 5)
    for (const event of ['pageshow', 'online', 'focus']) window.dispatchEvent(new Event(event))
    expect(refresh).not.toHaveBeenCalled()

    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(refresh).toHaveBeenCalledTimes(1)
    stop()
  })

  it('keeps narration that plays with the screen off signed in, and stops when it pauses', async () => {
    const refresh = vi.fn<() => Promise<unknown>>(async () => null)
    const playing = ref(true)
    visibility = 'hidden'
    const stop = keepMediaSignIn(ref(true), refresh, playing)
    expect(refresh).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(MEDIA_SIGN_IN_CHECK_MS * 3)
    expect(refresh).toHaveBeenCalledTimes(4)

    playing.value = false
    await nextTick()
    vi.advanceTimersByTime(MEDIA_SIGN_IN_CHECK_MS * 3)
    expect(refresh).toHaveBeenCalledTimes(4)
    stop()
  })
})
