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

  it('shows the time at the cued place at once, with no empty rows until Play', async () => {
    const mo = makeFakeMediaOverlay()
    const player = useMediaOverlay()
    mo.place.mockReturnValue({ sectionIndex: 3, position: 15, duration: 60, before: 0, after: 60, total: 120 })
    await player.cue(mo, () => mo.cue(3), book)
    expect(player.awaitingClock.value).toBe(false)
    expect(player.timeLeft.value).toMatchObject({ chapterElapsed: 15, chapterProgress: 0.25 })

    player.stop()
    mo.place.mockReturnValue(null)
    await player.cue(mo, () => mo.cue(3), book)
    expect(player.awaitingClock.value).toBe(false)
    expect(player.timeLeft.value).toBeNull()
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

  it('shows the player only once the place is known', async () => {
    const mo = makeFakeMediaOverlay()
    let place!: (cued: boolean) => void
    mo.cue.mockImplementation(() => new Promise<boolean>((resolve) => (place = resolve)))
    const player = useMediaOverlay()

    const cueing = player.cue(mo, () => mo.cue(3), book)
    expect(player.isActive.value).toBe(false)
    place(true)

    expect(await cueing).toBe(true)
    expect(player.isActive.value).toBe(true)
  })

  it('leaves a session started while the place was being found alone', async () => {
    const mo = makeFakeMediaOverlay()
    let place!: (cued: boolean) => void
    mo.cue.mockImplementation(() => new Promise<boolean>((resolve) => (place = resolve)))
    const player = useMediaOverlay()

    const cueing = player.cue(mo, () => mo.cue(3), book)
    player.start(mo, vi.fn<() => void>(), book)
    place(false)

    expect(await cueing).toBe(false)
    expect(player.isActive.value).toBe(true)
    expect(player.isPlaying.value).toBe(true)
    expect(mo.stop).not.toHaveBeenCalled()
  })
})
