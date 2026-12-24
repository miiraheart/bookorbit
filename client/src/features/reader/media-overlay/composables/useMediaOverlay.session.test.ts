import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { requestAudioFocus } from '@/lib/audio-focus'
import { useTtsMediaSession } from '@/features/tts/composables/useTtsMediaSession'
import type { TtsCurrentBook } from '@/features/tts/lib/tts-state'
import { useMediaOverlay } from './useMediaOverlay'
import { makeFakeMediaOverlay } from './useMediaOverlay.fixture'

const book: TtsCurrentBook = { bookId: 1, bookFileId: 2, title: 'Book', author: 'Author', coverUrl: null, totalChapters: 5 }
const clock = { sectionIndex: 1, position: 60, duration: 600, before: 0, after: 0, total: null }

function stubMediaSession() {
  const session = {
    metadata: null as { title?: string } | null,
    playbackState: 'none' as MediaSessionPlaybackState,
    setActionHandler: vi.fn<(action: MediaSessionAction, handler: MediaSessionActionHandler | null) => void>(),
    setPositionState: vi.fn<(state?: MediaPositionState) => void>(),
  }
  vi.stubGlobal(
    'MediaMetadata',
    class {
      constructor(init: MediaMetadataInit) {
        Object.assign(this, init)
      }
    },
  )
  Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: session })
  return session
}

const highlight = (text: string, sentence: string) => new CustomEvent('highlight', { detail: { text, sentence, sectionIndex: 1 } })
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('useMediaOverlay session', () => {
  const player = useMediaOverlay()
  let session: ReturnType<typeof stubMediaSession>
  const openedTts: ReturnType<typeof useTtsMediaSession>[] = []
  const openTts = () => {
    const tts = useTtsMediaSession()
    openedTts.push(tts)
    return tts
  }

  beforeEach(() => {
    session = stubMediaSession()
  })

  afterEach(() => {
    for (const tts of openedTts.splice(0)) tts.clearHandlers()
    player.stop()
    vi.unstubAllGlobals()
    Reflect.deleteProperty(navigator, 'mediaSession')
  })

  it('clears time left and the lock screen position when the overlay no longer knows the timing', () => {
    const mo = makeFakeMediaOverlay()
    player.start(mo, () => undefined, book)
    mo.dispatchEvent(new CustomEvent('progress', { detail: clock }))
    expect(player.timeLeft.value).not.toBeNull()

    mo.dispatchEvent(new CustomEvent('progress', { detail: null }))

    expect(player.timeLeft.value).toBeNull()
    expect(session.setPositionState).toHaveBeenLastCalledWith()
  })

  it('brings the sleep timer back when narration is started again after the end of the book', () => {
    const mo = makeFakeMediaOverlay()
    player.start(mo, () => undefined, book)
    player.sleepTimer.startTimer(15)
    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'ended' } }))
    expect(player.sleepTimer.activeMinutes.value).toBeNull()

    player.start(mo, () => undefined, book)

    expect(player.sleepTimer.activeMinutes.value).toBe(15)
  })

  it('lets Play work again once the overlay leaves the end, as after Previous', () => {
    const mo = makeFakeMediaOverlay()
    player.start(mo, () => undefined, book)
    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'ended' } }))

    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'paused' } }))
    player.toggle()

    expect(player.hasEnded.value).toBe(false)
    expect(mo.resume).toHaveBeenCalledOnce()
  })

  it('gives each player its title and buttons back when it plays again', async () => {
    const mo = makeFakeMediaOverlay()
    player.start(mo, () => undefined, book, { chapterTitle: async () => 'Chapter one' })
    mo.dispatchEvent(highlight('c.xhtml#s1-w0', 'c.xhtml#s1'))
    await settle()
    const tts = openTts()
    const ttsPlay = vi.fn<() => void>()
    tts.setMetadata({ ...book, title: 'Spoken book' })
    tts.registerHandlers({
      play: ttsPlay,
      pause: vi.fn<() => void>(),
      previoustrack: vi.fn<() => void>(),
      nexttrack: vi.fn<() => void>(),
      stop: vi.fn<() => void>(),
    })
    tts.setPlaybackState('paused')

    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'playing' } }))
    expect(session.metadata?.title).toBe('Chapter one')
    expect(session.playbackState).toBe('playing')
    expect(session.setActionHandler.mock.calls.filter(([action]) => action === 'stop').at(-1)?.[1]).toEqual(expect.any(Function))
    expect(session.setActionHandler.mock.calls.filter(([action, handler]) => action === 'play' && handler === ttsPlay)).toHaveLength(1)

    tts.setPlaybackState('playing')
    expect(session.metadata?.title).toBe('Spoken book')
    expect(session.setActionHandler.mock.calls.filter(([action, handler]) => action === 'play' && handler === ttsPlay)).toHaveLength(2)
  })

  it('opens a cued narration without taking the lock screen from a player that is playing', async () => {
    const tts = openTts()
    const ttsPlay = vi.fn<() => void>()
    tts.setMetadata({ ...book, title: 'Spoken book' })
    tts.registerHandlers({ play: ttsPlay, pause: vi.fn<() => void>(), previoustrack: vi.fn<() => void>(), nexttrack: vi.fn<() => void>() })
    tts.setPlaybackState('playing')

    const cued = await player.cue(makeFakeMediaOverlay(), async () => true, book)

    expect(cued).toBe(true)
    expect(session.metadata?.title).toBe('Spoken book')
    expect(session.playbackState).toBe('playing')
    expect(session.setActionHandler.mock.calls.filter(([action]) => action === 'play').at(-1)?.[1]).toBe(ttsPlay)
  })

  it('pauses narration that is still loading when another player takes the speakers', () => {
    const mo = makeFakeMediaOverlay()
    player.start(mo, () => undefined, book)
    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'paused' } }))
    mo.resume.mockReturnValue(false)
    player.resume()
    expect(player.isPlaying.value).toBe(false)

    requestAudioFocus('tts')

    expect(mo.pause).toHaveBeenCalled()
  })

  it('keeps a paused narration from writing on the lock screen of the player that took over', async () => {
    let releaseTitle!: (title: string) => void
    const mo = makeFakeMediaOverlay()
    player.start(mo, () => undefined, book, { chapterTitle: () => new Promise((resolve) => (releaseTitle = resolve)) })
    mo.dispatchEvent(highlight('c.xhtml#s1-w0', 'c.xhtml#s1'))
    mo.dispatchEvent(new CustomEvent('progress', { detail: clock }))
    session.setPositionState.mockClear()

    const tts = openTts()
    tts.setMetadata({ ...book, title: 'Spoken book' })
    releaseTitle('Chapter of the paused book')
    await settle()
    mo.dispatchEvent(new CustomEvent('progress', { detail: clock }))

    expect(session.metadata?.title).toBe('Spoken book')
    expect(session.setPositionState).toHaveBeenCalledTimes(1)
    expect(session.setPositionState).toHaveBeenCalledWith()
  })
})
