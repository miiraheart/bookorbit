import { describe, expect, it, vi, beforeEach } from 'vitest'
import { i18n } from '@/i18n'
import { useMediaOverlay } from './useMediaOverlay'
import type { FoliateMediaOverlay } from '@/features/reader/epub/composables/useFoliate'
import type { TtsCurrentBook } from '@/features/tts/lib/tts-state'

function makeFakeMediaOverlay() {
  const mo = new EventTarget() as FoliateMediaOverlay & {
    start: ReturnType<typeof vi.fn>
    pause: ReturnType<typeof vi.fn>
    resume: ReturnType<typeof vi.fn>
    stop: ReturnType<typeof vi.fn>
    next: ReturnType<typeof vi.fn>
    prev: ReturnType<typeof vi.fn>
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
  mo.setRate = vi.fn<(rate: number) => void>()
  mo.setVolume = vi.fn<(volume: number) => void>()
  mo.unlock = vi.fn<() => void>()
  return mo
}

const book: TtsCurrentBook = {
  bookId: 1,
  bookFileId: 2,
  title: 'Test Book',
  author: 'Author',
  coverUrl: null,
  totalChapters: 5,
}

describe('useMediaOverlay', () => {
  beforeEach(() => {
    useMediaOverlay().stop()
  })

  it('start activates playback, applies rate/volume and invokes the start fn', () => {
    const mo = makeFakeMediaOverlay()
    const startFn = vi.fn<() => void>()
    const player = useMediaOverlay()

    player.start(mo, startFn, book)

    expect(player.isActive.value).toBe(true)
    expect(player.isPlaying.value).toBe(true)
    expect(player.currentBook.value).toEqual(book)
    expect(mo.setRate).toHaveBeenCalledWith(player.rate.value)
    expect(mo.setVolume).toHaveBeenCalledWith(player.volume.value)
    expect(startFn).toHaveBeenCalledOnce()
  })

  it('returns the start function result', async () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    const result = Promise.resolve('started')

    expect(player.start(mo, () => result, book)).toBe(result)
    await result
  })

  it('toggle pauses then resumes the underlying instance', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)

    player.toggle()
    expect(mo.pause).toHaveBeenCalledOnce()
    expect(player.isPlaying.value).toBe(false)

    player.toggle()
    expect(mo.resume).toHaveBeenCalledOnce()
    expect(player.isPlaying.value).toBe(true)
  })

  it('next/prev delegate to the instance', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)

    player.nextSentence()
    player.prevSentence()

    expect(mo.next).toHaveBeenCalledOnce()
    expect(mo.prev).toHaveBeenCalledOnce()
  })

  it('setRate clamps to the supported range and forwards to the instance', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)

    player.setRate(10)
    expect(player.rate.value).toBe(4)
    expect(mo.setRate).toHaveBeenLastCalledWith(4)

    player.setRate(0.1)
    expect(player.rate.value).toBe(0.5)
    expect(mo.setRate).toHaveBeenLastCalledWith(0.5)
  })

  it('stop tears down state and stops the instance', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)

    player.stop()

    expect(mo.stop).toHaveBeenCalledOnce()
    expect(player.isActive.value).toBe(false)
    expect(player.isPlaying.value).toBe(false)
    expect(player.currentBook.value).toBeNull()
  })

  it('highlight events track the fragment and its sentence without claiming playback', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)
    player.pause()

    mo.dispatchEvent(new CustomEvent('highlight', { detail: { text: 'ch.xhtml#s1-w2', sentence: 'ch.xhtml#s1', sectionIndex: 3 } }))

    expect(player.isPlaying.value).toBe(false)
    expect(player.currentFragment.value).toBe('ch.xhtml#s1-w2')
    expect(player.currentSentenceFragment.value).toBe('ch.xhtml#s1')
    expect(player.currentSectionIndex.value).toBe(3)
  })

  it('uses the fragment as its own sentence when the book narrates whole sentences', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)

    mo.dispatchEvent(new CustomEvent('highlight', { detail: { text: 'ch.xhtml#s4', sentence: null, sectionIndex: 3 } }))

    expect(player.currentSentenceFragment.value).toBe('ch.xhtml#s4')
  })

  it('follows the state the audio reports, including a pause made by the system', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)

    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'paused' } }))
    expect(player.isPlaying.value).toBe(false)

    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'playing' } }))
    expect(player.isPlaying.value).toBe(true)
  })

  it('shows a translated message, not the browser text, when playback is refused, and clears it on resume', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)

    const refused = new Error('The request is not allowed by the user agent or the platform in the current context')
    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'blocked' } }))
    mo.dispatchEvent(new CustomEvent('error', { detail: { code: 'blocked', cause: refused } }))

    expect(player.isPlaying.value).toBe(false)
    expect(player.errorCode.value).toBe('blocked')
    expect(player.error.value).toBe(i18n.global.t('reader.narration.errors.blocked'))
    expect(player.error.value).not.toContain('user agent')

    player.resume()
    expect(player.error.value).toBeNull()
    expect(mo.resume).toHaveBeenCalledOnce()
  })

  it('ends the session cleanly at the end of the book', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)
    player.sleepTimer.startTimer(15)

    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'ended' } }))

    expect(player.isPlaying.value).toBe(false)
    expect(player.hasEnded.value).toBe(true)
    expect(player.sleepTimer.activeMinutes.value).toBeNull()
    player.toggle()
    expect(mo.resume).not.toHaveBeenCalled()
  })

  it('moves a running session to a new place without stopping it or its sleep timer', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)
    player.sleepTimer.startTimer(15)
    const seek = vi.fn<() => void>()

    player.start(mo, seek, book)

    expect(seek).toHaveBeenCalledOnce()
    expect(mo.stop).not.toHaveBeenCalled()
    expect(player.sleepTimer.activeMinutes.value).toBe(15)
    expect(player.isActive.value).toBe(true)
  })

  it('reports time left from the overlay clock at the current speed', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book, { durationSeconds: null })
    player.setRate(2)

    mo.dispatchEvent(new CustomEvent('progress', { detail: { sectionIndex: 1, position: 60, duration: 600, before: 600, after: 1200, total: null } }))

    expect(player.timeLeft.value).toEqual({ chapter: 270, book: 870, chapterProgress: 0.1 })
    player.setRate(1)
  })

  it('lets the sleep timer fire from the audio clock when the interval is held back', () => {
    vi.useFakeTimers()
    try {
      const mo = makeFakeMediaOverlay()
      const player = useMediaOverlay()
      player.start(mo, vi.fn<() => void>(), book)
      player.sleepTimer.startTimer(5)

      vi.setSystemTime(Date.now() + 5 * 60_000)
      mo.dispatchEvent(new CustomEvent('progress', { detail: { sectionIndex: 0, position: 1, duration: 2, before: 0, after: 0, total: null } }))

      expect(mo.pause).toHaveBeenCalledOnce()
      expect(player.isPlaying.value).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('primes the overlay so the tap that starts narration unlocks its audio', () => {
    const mo = makeFakeMediaOverlay()

    useMediaOverlay().prime(mo)

    expect(mo.unlock).toHaveBeenCalledOnce()
  })

  it('stop clears the tracked fragment', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)
    mo.dispatchEvent(new CustomEvent('highlight', { detail: { text: 'ch.xhtml#s9', sectionIndex: 3 } }))
    expect(player.currentFragment.value).toBe('ch.xhtml#s9')

    player.stop()
    expect(player.currentFragment.value).toBeNull()
    expect(player.currentSectionIndex.value).toBeNull()
  })
})
