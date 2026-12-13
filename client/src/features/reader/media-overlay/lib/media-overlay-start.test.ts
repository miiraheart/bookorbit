import { describe, expect, it, vi } from 'vitest'
import type { FoliateMediaOverlay } from '@/features/reader/epub/composables/useFoliate'
import { nothingToNarrate, startMediaOverlayWithFallback } from './media-overlay-start'

function makeMediaOverlay(start: FoliateMediaOverlay['start']): FoliateMediaOverlay {
  const mediaOverlay = new EventTarget() as FoliateMediaOverlay
  mediaOverlay.start = start
  mediaOverlay.pause = vi.fn<() => void>()
  mediaOverlay.resume = vi.fn<() => void>()
  mediaOverlay.stop = vi.fn<() => void>()
  mediaOverlay.next = vi.fn<() => void>()
  mediaOverlay.prev = vi.fn<() => void>()
  mediaOverlay.setRate = vi.fn<(rate: number) => void>()
  mediaOverlay.setVolume = vi.fn<(volume: number) => void>()
  return mediaOverlay
}

describe('startMediaOverlayWithFallback', () => {
  it('waits for a matching start without launching a time-based fallback', async () => {
    let resolveStart!: (found: boolean) => void
    const firstStart = new Promise<boolean>((resolve) => {
      resolveStart = resolve
    })
    const start = vi.fn<FoliateMediaOverlay['start']>(() => firstStart)
    const mediaOverlay = makeMediaOverlay(start)
    const filter = (item: { text: string }) => item.text.endsWith('#selected')

    const result = startMediaOverlayWithFallback(mediaOverlay, 3, filter, () => true)

    expect(start).toHaveBeenCalledOnce()
    resolveStart(true)
    await result
    expect(start).toHaveBeenCalledOnce()
  })

  it('falls back to the section start only when no matching SMIL entry exists', async () => {
    const start = vi.fn<FoliateMediaOverlay['start']>().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const mediaOverlay = makeMediaOverlay(start)
    const filter = (item: { text: string }) => item.text.endsWith('#missing')

    await startMediaOverlayWithFallback(mediaOverlay, 3, filter, () => true)

    expect(start).toHaveBeenNthCalledWith(1, 3, filter)
    expect(start).toHaveBeenNthCalledWith(2, 3)
  })

  it('does not fall back after the request is no longer current', async () => {
    const start = vi.fn<FoliateMediaOverlay['start']>().mockResolvedValue(false)
    const mediaOverlay = makeMediaOverlay(start)
    const filter = (item: { text: string }) => item.text.endsWith('#missing')

    await startMediaOverlayWithFallback(mediaOverlay, 3, filter, () => false)

    expect(start).toHaveBeenCalledOnce()
  })

  it('tells whether narration found a place, after the fallback too', async () => {
    const nothing = makeMediaOverlay(vi.fn<FoliateMediaOverlay['start']>().mockResolvedValue(false))
    expect(
      await startMediaOverlayWithFallback(
        nothing,
        9,
        (item) => item.text.endsWith('#x'),
        () => true,
      ),
    ).toBe(false)
    expect(await startMediaOverlayWithFallback(nothing, 9, null, () => true)).toBe(false)
    const fallback = makeMediaOverlay(vi.fn<FoliateMediaOverlay['start']>().mockResolvedValueOnce(false).mockResolvedValueOnce(true))
    expect(
      await startMediaOverlayWithFallback(
        fallback,
        2,
        (item) => item.text.endsWith('#x'),
        () => true,
      ),
    ).toBe(true)
  })

  it('closes only a new session that found no narration, never one that failed to load', () => {
    const fresh = { started: false, continuing: false, current: true, active: true, failed: false }
    expect(nothingToNarrate(fresh)).toBe(true)
    expect(nothingToNarrate({ ...fresh, failed: true })).toBe(false)
    expect(nothingToNarrate({ ...fresh, started: true })).toBe(false)
    expect(nothingToNarrate({ ...fresh, continuing: true })).toBe(false)
    expect(nothingToNarrate({ ...fresh, current: false })).toBe(false)
    expect(nothingToNarrate({ ...fresh, active: false })).toBe(false)
  })
})
