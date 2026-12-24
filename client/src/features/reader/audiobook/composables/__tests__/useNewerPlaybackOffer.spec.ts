import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import type { AudiobookPlaybackState } from '@bookorbit/types'
import { useNewerPlaybackOffer } from '../useNewerPlaybackOffer'

const ASSET_ID = 'aud_00000000-0000-4000-8000-000000000001'
const newer: AudiobookPlaybackState = {
  assetId: ASSET_ID,
  positionMs: 63_000,
  percentage: 63,
  completed: false,
  capturedAt: '2026-12-20T21:47:00.000Z',
  revision: 9,
  manifestRevision: 'a'.repeat(64),
}

function setup(found: AudiobookPlaybackState | null) {
  const isPlaying = ref(true)
  const progress = {
    checkForNewerState: vi.fn<(here: unknown) => Promise<AudiobookPlaybackState | null>>().mockResolvedValue(found),
    followState: vi.fn<(state: AudiobookPlaybackState) => void>(),
    keepOwnPosition: vi.fn<(state: AudiobookPlaybackState) => void>(),
    update: vi.fn<(assetId: string, seconds: number) => void>(),
    flush: vi.fn<() => void>(),
  }
  const goTo = vi.fn<(state: AudiobookPlaybackState) => void>()
  let offer!: ReturnType<typeof useNewerPlaybackOffer>
  mount(
    defineComponent({
      setup() {
        offer = useNewerPlaybackOffer({
          progress,
          isPlaying,
          here: () => ({ assetId: ASSET_ID, positionMs: 29_750 }),
          localPercentage: () => 29.75,
          goTo,
        })
        return () => h('div')
      },
    }),
  )
  return { offer, progress, isPlaying, goTo }
}

describe('useNewerPlaybackOffer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('resumes a short pause without asking', async () => {
    const { offer, progress, isPlaying } = setup(newer)
    isPlaying.value = false
    await nextTick()
    vi.advanceTimersByTime(10_000)

    await expect(offer.beforeResume()).resolves.toBe(true)
    expect(progress.checkForNewerState).not.toHaveBeenCalled()
  })

  it('asks before resuming a long pause when another device moved on, and goes there when followed', async () => {
    const { offer, progress, isPlaying, goTo } = setup(newer)
    isPlaying.value = false
    await nextTick()
    vi.advanceTimersByTime(60_000)

    await expect(offer.beforeResume()).resolves.toBe(false)
    expect(offer.newerState.value).toEqual(newer)
    expect(offer.localPercentage.value).toBe(29.75)

    offer.follow()
    expect(progress.followState).toHaveBeenCalledWith(newer)
    expect(goTo).toHaveBeenCalledWith(newer)
    expect(offer.newerState.value).toBeNull()
  })

  it('saves its own place over the newer one when the listener stays', () => {
    const { offer, progress } = setup(null)
    offer.offer(newer)

    offer.stay()

    expect(progress.keepOwnPosition).toHaveBeenCalledWith(newer)
    expect(progress.update).toHaveBeenCalledWith(ASSET_ID, 29.75)
    expect(progress.flush).toHaveBeenCalled()
  })

  it('asks again on return to the tab', async () => {
    const { offer, isPlaying } = setup(newer)
    isPlaying.value = false
    await nextTick()

    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(offer.newerState.value).toEqual(newer))
  })
})
