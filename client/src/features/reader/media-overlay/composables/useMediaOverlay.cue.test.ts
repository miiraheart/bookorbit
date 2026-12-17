import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAudioFocusOwner, releaseAudioFocusOwner } from '@/lib/audio-focus'
import { useMediaOverlay } from './useMediaOverlay'
import { makeFakeMediaOverlay } from './useMediaOverlay.fixture'
import type { TtsCurrentBook } from '@/features/tts/lib/tts-state'

const book: TtsCurrentBook = { bookId: 1, bookFileId: 2, title: 'Test Book', author: 'Author', coverUrl: null, totalChapters: 5 }

describe('useMediaOverlay: a session opened paused when the book opens', () => {
  beforeEach(() => {
    useMediaOverlay().stop()
  })

  it('shows the player paused at the cued place, without taking the speakers from another player', async () => {
    const otherPause = vi.fn<() => void>()
    registerAudioFocusOwner('tts', otherPause)
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()

    expect(await player.cue(mo, () => mo.cue(3), book)).toBe(true)

    expect(mo.cue).toHaveBeenCalledWith(3)
    expect(player.isActive.value).toBe(true)
    expect(player.isPlaying.value).toBe(false)
    expect(player.currentBook.value).toEqual(book)
    expect(mo.setRate).toHaveBeenCalledWith(player.rate.value)
    expect(otherPause).not.toHaveBeenCalled()
    releaseAudioFocusOwner('tts')
  })

  it('closes again when there is nothing to narrate from there', async () => {
    const mo = makeFakeMediaOverlay()
    mo.cue.mockResolvedValue(false)
    const player = useMediaOverlay()

    expect(await player.cue(mo, () => mo.cue(3), book)).toBe(false)

    expect(player.isActive.value).toBe(false)
  })

  it('leaves a session that is already open alone', async () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)
    const cueFn = vi.fn<() => Promise<boolean>>()

    expect(await player.cue(mo, cueFn, book)).toBe(false)

    expect(cueFn).not.toHaveBeenCalled()
    expect(player.isPlaying.value).toBe(true)
  })

  it('unlocks the audio inside the tap on Play, before anything loads', async () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    await player.cue(mo, () => mo.cue(3), book)
    const order: string[] = []
    mo.unlock.mockImplementation(() => void order.push('unlock'))
    mo.resume.mockImplementation(() => void order.push('resume'))

    player.toggle()

    expect(order).toEqual(['unlock', 'resume'])
    expect(player.isPlaying.value).toBe(true)
  })
})
