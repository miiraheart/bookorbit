import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTtsMediaSession } from './useTtsMediaSession'

type Handler = MediaSessionActionHandler | null

function stubMediaSession() {
  const handlers = new Map<MediaSessionAction, Handler>()
  const session = {
    metadata: null as MediaMetadataInit | null,
    playbackState: 'none' as MediaSessionPlaybackState,
    setActionHandler: vi.fn<(action: MediaSessionAction, handler: Handler) => void>((action, handler) => void handlers.set(action, handler)),
    setPositionState: vi.fn<() => void>(),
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
  return { session, handlers }
}

const book = { title: 'The Long Orbit', author: 'Ada Vance', coverUrl: null }
const noop = () => {}

describe('useTtsMediaSession: one media session shared by the players', () => {
  let media: ReturnType<typeof stubMediaSession>
  const opened: ReturnType<typeof useTtsMediaSession>[] = []
  const open = () => {
    const player = useTtsMediaSession()
    opened.push(player)
    return player
  }

  beforeEach(() => {
    media = stubMediaSession()
  })

  afterEach(() => {
    for (const player of opened.splice(0)) player.clearHandlers()
    vi.unstubAllGlobals()
    Reflect.deleteProperty(navigator, 'mediaSession')
  })

  it('sets the seek actions a player has, and clears the ones a player without them would inherit', () => {
    const audiobook = open()
    const back = vi.fn<() => void>()
    audiobook.registerHandlers({ play: noop, pause: noop, previoustrack: noop, nexttrack: noop, seekbackward: back, seekforward: noop })
    audiobook.setPlaybackState('playing')
    expect(media.handlers.get('seekbackward')).toBe(back)

    const narration = open()
    narration.setMetadata(book)
    narration.registerHandlers({ play: noop, pause: noop, previoustrack: noop, nexttrack: noop, stop: noop })

    expect(media.handlers.get('seekbackward')).toBeNull()
    expect(media.handlers.get('seekforward')).toBeNull()
  })

  it('gives the lock screen back to the player still open when the one that took it closes', () => {
    const tts = open()
    const ttsPlay = vi.fn<() => void>()
    tts.setMetadata(book)
    tts.registerHandlers({ play: ttsPlay, pause: noop, previoustrack: noop, nexttrack: noop, stop: noop })
    tts.setPlaybackState('playing')
    tts.setPlaybackState('paused')

    const audiobook = open()
    audiobook.offerMetadata({ ...book, title: 'Another Book' })
    audiobook.registerHandlers({ play: noop, pause: noop, previoustrack: noop, nexttrack: noop, seekbackward: noop, seekforward: noop })
    audiobook.setPlaybackState('playing')
    expect(media.session.metadata).toMatchObject({ title: 'Another Book' })

    audiobook.clearHandlers()

    expect(media.handlers.get('play')).toBe(ttsPlay)
    expect(media.handlers.get('seekbackward')).toBeNull()
    expect(media.session.metadata).toMatchObject({ title: 'The Long Orbit' })
    expect(media.session.playbackState).toBe('paused')
  })

  it('empties the lock screen when the last player closes', () => {
    const audiobook = open()
    audiobook.setMetadata(book)
    audiobook.registerHandlers({ play: noop, pause: noop, previoustrack: noop, nexttrack: noop })
    audiobook.setPlaybackState('playing')

    audiobook.clearHandlers()

    expect(media.session.metadata).toBeNull()
    expect(media.session.playbackState).toBe('none')
    expect(media.handlers.get('play')).toBeNull()
  })

  it('keeps the controls of the player that is playing when another one opens, until that one plays', () => {
    const tts = open()
    const ttsPlay = vi.fn<() => void>()
    tts.setMetadata(book)
    tts.registerHandlers({ play: ttsPlay, pause: noop, previoustrack: noop, nexttrack: noop, stop: noop })
    tts.setPlaybackState('playing')

    const audiobook = open()
    const audiobookPlay = vi.fn<() => void>()
    audiobook.offerMetadata({ ...book, title: 'Another Book' })
    audiobook.registerHandlers({ play: audiobookPlay, pause: noop, previoustrack: noop, nexttrack: noop, seekbackward: noop, seekforward: noop })

    expect(media.handlers.get('play')).toBe(ttsPlay)
    expect(media.handlers.get('seekbackward')).toBeNull()
    expect(media.session.metadata).toMatchObject({ title: 'The Long Orbit' })

    audiobook.setPlaybackState('playing')
    expect(media.handlers.get('play')).toBe(audiobookPlay)
    expect(media.session.metadata).toMatchObject({ title: 'Another Book' })
  })

  it('keeps the lock screen with the player that started last while an earlier one goes on reporting playing', () => {
    const tts = open()
    tts.setMetadata(book)
    tts.registerHandlers({ play: noop, pause: noop, previoustrack: noop, nexttrack: noop, stop: noop })
    tts.setPlaybackState('playing')
    const audiobook = open()
    const audiobookPlay = vi.fn<() => void>()
    audiobook.offerMetadata({ ...book, title: 'Another Book' })
    audiobook.registerHandlers({ play: audiobookPlay, pause: noop, previoustrack: noop, nexttrack: noop, seekbackward: noop, seekforward: noop })
    audiobook.setPlaybackState('playing')

    tts.setPlaybackState('playing')

    expect(media.handlers.get('play')).toBe(audiobookPlay)
    expect(media.session.metadata).toMatchObject({ title: 'Another Book' })

    tts.setPlaybackState('paused')
    tts.setPlaybackState('playing')
    expect(media.session.metadata).toMatchObject({ title: 'The Long Orbit' })
  })

  it.each(['paused', 'none'] as const)('lets a player that opens take the lock screen from one that is %s', (state) => {
    const tts = open()
    tts.setMetadata(book)
    tts.registerHandlers({ play: noop, pause: noop, previoustrack: noop, nexttrack: noop, stop: noop })
    tts.setPlaybackState('playing')
    tts.setPlaybackState(state)

    const audiobook = open()
    const audiobookPlay = vi.fn<() => void>()
    audiobook.offerMetadata({ ...book, title: 'Another Book' })
    audiobook.registerHandlers({ play: audiobookPlay, pause: noop, previoustrack: noop, nexttrack: noop, seekbackward: noop, seekforward: noop })

    expect(media.handlers.get('play')).toBe(audiobookPlay)
    expect(media.session.metadata).toMatchObject({ title: 'Another Book' })
  })

  it('leaves the controls of the playing player alone when another player closes', () => {
    const tts = open()
    const ttsPlay = vi.fn<() => void>()
    tts.setMetadata(book)
    tts.registerHandlers({ play: ttsPlay, pause: noop, previoustrack: noop, nexttrack: noop, stop: noop })
    tts.setPlaybackState('playing')
    const audiobook = open()
    audiobook.registerHandlers({ play: noop, pause: noop, previoustrack: noop, nexttrack: noop })

    audiobook.clearHandlers()

    expect(media.handlers.get('play')).toBe(ttsPlay)
  })

  it("shows a player's book at once when nothing else holds the media session", () => {
    const audiobook = open()

    audiobook.offerMetadata(book)

    expect(media.session.metadata).toMatchObject({ title: 'The Long Orbit', artist: 'Ada Vance' })
  })
})
