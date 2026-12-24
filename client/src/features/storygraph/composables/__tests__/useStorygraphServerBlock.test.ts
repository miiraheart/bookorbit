import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import type { StorygraphSettings } from '@bookorbit/types'

const settings = ref<Partial<StorygraphSettings> | null>(null)
const fetchSettings = vi.fn<() => Promise<void>>()

vi.mock('../useStorygraphSettings', () => ({
  useStorygraphSettings: () => ({ settings, fetchSettings }),
}))

import { useStorygraphServerBlock } from '../useStorygraphServerBlock'

describe('useStorygraphServerBlock', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-17T12:00:00.000Z'))
    fetchSettings.mockReset().mockResolvedValue(undefined)
    settings.value = null
  })

  afterEach(() => vi.useRealTimers())

  it('reloads the settings once the pause should have ended, so a lifted pause stops showing', async () => {
    const scope = effectScope()
    const block = scope.run(() => useStorygraphServerBlock())!
    settings.value = { serverBlock: { detectedAt: '2026-12-17T11:50:00.000Z', retryAt: '2026-12-17T12:10:00.000Z' } }
    await vi.advanceTimersByTimeAsync(0)
    expect(block.notice.value).toContain('StoryGraph is blocking the server (bot check)')

    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(fetchSettings).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fetchSettings).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('follows a renewed pause and stops when the view goes away', async () => {
    const scope = effectScope()
    scope.run(() => useStorygraphServerBlock())
    settings.value = { serverBlock: { detectedAt: '2026-12-17T11:50:00.000Z', retryAt: '2026-12-17T12:10:00.000Z' } }
    await vi.advanceTimersByTimeAsync(0)
    settings.value = { serverBlock: { detectedAt: '2026-12-17T12:00:00.000Z', retryAt: '2026-12-17T13:00:00.000Z' } }
    await vi.advanceTimersByTimeAsync(15 * 60_000)
    expect(fetchSettings).not.toHaveBeenCalled()

    scope.stop()
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(fetchSettings).not.toHaveBeenCalled()
  })
})
