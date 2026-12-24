import { vi } from 'vitest'
import type { FoliateMediaOverlay } from '@/features/reader/epub/composables/useFoliate'

/** A foliate overlay whose methods are spies, for tests of the composable and the player. */
export function makeFakeMediaOverlay() {
  const mo = new EventTarget() as FoliateMediaOverlay & {
    start: ReturnType<typeof vi.fn>
    pause: ReturnType<typeof vi.fn>
    resume: ReturnType<typeof vi.fn>
    stop: ReturnType<typeof vi.fn>
    next: ReturnType<typeof vi.fn>
    prev: ReturnType<typeof vi.fn>
    seekBy: ReturnType<typeof vi.fn>
    narrates: ReturnType<typeof vi.fn>
    cue: ReturnType<typeof vi.fn>
    place: ReturnType<typeof vi.fn>
    setRate: ReturnType<typeof vi.fn>
    setVolume: ReturnType<typeof vi.fn>
    unlock: ReturnType<typeof vi.fn>
  }
  mo.start = vi.fn<FoliateMediaOverlay['start']>().mockResolvedValue(true)
  mo.pause = vi.fn<() => void>()
  mo.resume = vi.fn<() => void>()
  mo.stop = vi.fn<() => void>()
  mo.next = vi.fn<() => void>()
  mo.prev = vi.fn<() => void>()
  mo.seekBy = vi.fn<FoliateMediaOverlay['seekBy']>().mockResolvedValue(undefined)
  mo.narrates = vi.fn<FoliateMediaOverlay['narrates']>().mockResolvedValue(true)
  mo.cue = vi.fn<FoliateMediaOverlay['cue']>().mockResolvedValue(true)
  mo.place = vi.fn<FoliateMediaOverlay['place']>().mockReturnValue(null)
  mo.setRate = vi.fn<(rate: number) => void>()
  mo.setVolume = vi.fn<(volume: number) => void>()
  mo.unlock = vi.fn<() => void>()
  return mo
}
