import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAudioFocusOwner, releaseAudioFocusOwner } from '@/lib/audio-focus'
import { useMediaOverlay } from './useMediaOverlay'
import { makeFakeMediaOverlay } from './useMediaOverlay.fixture'
import type { TtsCurrentBook } from '@/features/tts/lib/tts-state'

const book: TtsCurrentBook = { bookId: 1, bookFileId: 2, title: 'Test Book', author: 'Author', coverUrl: null, totalChapters: 5 }

describe('useMediaOverlay: 10 s skips and moves to a tapped place', () => {
  beforeEach(() => {
    useMediaOverlay().stop()
  })

  it('skips 10 s back and forward through the overlay', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)

    player.skipBack()
    player.skipForward()

    expect(mo.seekBy.mock.calls).toEqual([[-10], [10]])
  })

  it('does nothing without a session', () => {
    const player = useMediaOverlay()
    expect(() => player.skipBack()).not.toThrow()
    expect(player.moveTo(vi.fn<() => Promise<boolean>>())).toBeNull()
  })

  it('after the end, goes back with the sleep timer the session had, and does not go forward', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)
    player.sleepTimer.startTimer(15)
    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'ended' } }))

    player.skipForward()
    expect(mo.seekBy).not.toHaveBeenCalled()

    player.skipBack()
    expect(mo.seekBy).toHaveBeenCalledWith(-10)
    expect(player.sleepTimer.activeMinutes.value).toBe(15)
  })

  it('moves an open session to a tapped place without touching its speed', async () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)
    player.setRate(1.5)
    mo.setRate.mockClear()
    const move = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)

    expect(await player.moveTo(move)).toBe(true)

    expect(move).toHaveBeenCalledOnce()
    expect(mo.setRate).not.toHaveBeenCalled()
    expect(mo.stop).not.toHaveBeenCalled()
  })

  it('counts every transport command, so a tap made before one can be dropped', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)

    for (const command of [player.skipBack, player.skipForward, player.nextSentence, player.prevSentence, player.toggle]) {
      const mark = player.transportMark()
      command()
      expect(player.transportMark()).not.toBe(mark)
    }
  })

  it('counts lock screen play and pause, losing the speakers, and a new start as commands too', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)

    for (const command of [player.pause, player.resume, () => player.start(mo, vi.fn<() => void>(), book)]) {
      const mark = player.transportMark()
      command()
      expect(player.transportMark()).not.toBe(mark)
    }
  })

  it('does not take the speakers from another player for a skip while paused', () => {
    const otherPause = vi.fn<() => void>()
    registerAudioFocusOwner('tts', otherPause)
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)
    player.pause()
    otherPause.mockClear()

    player.skipForward()
    expect(otherPause).not.toHaveBeenCalled()

    player.resume()
    otherPause.mockClear()
    player.skipForward()
    expect(otherPause).toHaveBeenCalledOnce()
    releaseAudioFocusOwner('tts')
  })

  it('clears a load error once a later move reaches its place, even while paused', () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)
    player.pause()

    mo.dispatchEvent(new CustomEvent('error', { detail: { code: 'load' } }))
    expect(player.errorCode.value).toBe('load')

    mo.dispatchEvent(new CustomEvent('highlight', { detail: { text: 'c.xhtml#w3', sentence: null, sectionIndex: 1 } }))
    expect(player.errorCode.value).toBeNull()
    expect(player.isPlaying.value).toBe(false)
  })
})
