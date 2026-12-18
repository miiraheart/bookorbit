import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { MEDIA_SIGN_IN_CHECK_MS, keepMediaSignIn } from '../media-sign-in'

describe('keepMediaSignIn', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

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
})
