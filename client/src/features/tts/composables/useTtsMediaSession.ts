import type { TtsCurrentBook } from '../lib/tts-state'
import { createCoverFillArtworkUrl } from '@/features/book/lib/cover-fill-artwork'

// The browser has one media session. The player that last started owns it: a paused player's late
// updates (a chapter title, a position) must not show on the controls of the one playing now.
let owner: symbol | null = null

/** The book a player shows on the lock screen. */
export type MediaSessionBook = Pick<TtsCurrentBook, 'title' | 'author' | 'coverUrl'>

type Action = () => void
/** What a player answers on the lock screen; an action it does not have is cleared, never inherited. */
type MediaHandlers = {
  play: Action
  pause: Action
  previoustrack: Action
  nexttrack: Action
  stop?: Action
  seekbackward?: Action
  seekforward?: Action
}
const ACTIONS = ['play', 'pause', 'previoustrack', 'nexttrack', 'stop', 'seekbackward', 'seekforward'] as const

export function useTtsMediaSession() {
  const me = Symbol('media-session-user')
  let artworkUrl: string | null = null
  let metadataRevision = 0
  const owns = () => owner === null || owner === me
  let shown: { book: MediaSessionBook; chapterTitle: string | null } | null = null
  let actions: MediaHandlers | null = null

  function releaseArtwork() {
    metadataRevision++
    if (!artworkUrl) return
    URL.revokeObjectURL(artworkUrl)
    artworkUrl = null
  }

  function claim(): boolean {
    if (owner === me) return false
    owner = me
    clearPositionState()
    return true
  }

  /** Takes over the media session for this player, with the book as its title. */
  function setMetadata(book: MediaSessionBook) {
    if (!('mediaSession' in navigator)) return
    claim()
    publishMetadata(book, null)
  }

  /** Shows the chapter being heard; kept for later while another player owns the media session. */
  function updateMetadata(book: MediaSessionBook, chapterTitle: string | null) {
    if (!('mediaSession' in navigator)) return
    if (owner !== me) shown = { book, chapterTitle }
    else publishMetadata(book, chapterTitle)
  }

  /**
   * Shows the book at once when no other player holds the media session; otherwise keeps it for when this
   * player starts playing, so opening a player never takes the lock screen from one that is playing.
   */
  function offerMetadata(book: MediaSessionBook) {
    if (!('mediaSession' in navigator)) return
    if (owner === null || owner === me) setMetadata(book)
    else shown = { book, chapterTitle: null }
  }

  function publishMetadata(book: MediaSessionBook, chapterTitle: string | null) {
    shown = { book, chapterTitle }
    releaseArtwork()
    const revision = metadataRevision
    const metadata = (artwork: MediaImage[] = []) =>
      new MediaMetadata({
        title: chapterTitle ?? book.title,
        artist: book.author ?? '',
        album: chapterTitle ? book.title : 'BookOrbit',
        artwork,
      })

    navigator.mediaSession.metadata = metadata()
    if (!book.coverUrl) return

    void createCoverFillArtworkUrl(book.coverUrl).then((nextArtworkUrl) => {
      if (!nextArtworkUrl) return
      if (revision !== metadataRevision || owner !== me) {
        URL.revokeObjectURL(nextArtworkUrl)
        return
      }
      artworkUrl = nextArtworkUrl
      navigator.mediaSession.metadata = metadata([{ src: nextArtworkUrl, sizes: '512x512', type: 'image/jpeg' }])
    })
  }

  /** A player that starts playing takes the media session back; a paused one only updates its own. */
  function setPlaybackState(state: 'playing' | 'paused' | 'none') {
    if (!('mediaSession' in navigator)) return
    if (state === 'playing') {
      if (claim()) {
        if (shown) publishMetadata(shown.book, shown.chapterTitle)
        if (actions) applyHandlers(actions)
      }
    } else if (!owns()) return
    navigator.mediaSession.playbackState = state
  }

  function clearPositionState() {
    try {
      navigator.mediaSession.setPositionState?.()
    } catch {
      // Nothing to clear on browsers without position support.
    }
  }

  function setPositionState(state: { duration: number; position: number; playbackRate: number } | null) {
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState || !owns()) return
    if (!state) return clearPositionState()
    try {
      navigator.mediaSession.setPositionState({ ...state, position: Math.min(state.position, state.duration) })
    } catch {
      // Some browsers reject position states they cannot show; the lock screen then simply has no scrubber.
    }
  }

  /** Keeps this player's actions; they go on the lock screen now only if no other player holds it. */
  function registerHandlers(handlers: MediaHandlers) {
    if (!('mediaSession' in navigator)) return
    actions = handlers
    if (owns()) applyHandlers(handlers)
  }

  function applyHandlers(handlers: MediaHandlers) {
    for (const action of ACTIONS) setAction(action, handlers[action] ?? null)
  }

  function setAction(action: MediaSessionAction, handler: Action | null) {
    try {
      navigator.mediaSession.setActionHandler(action, handler)
    } catch {
      // A browser that does not know an action (seeking on some) refuses it; the others still apply.
    }
  }

  function clearHandlers() {
    if (!('mediaSession' in navigator)) return
    actions = null
    shown = null
    releaseArtwork()
    if (!owns()) return
    owner = null
    for (const action of ACTIONS) setAction(action, null)
  }

  return {
    setMetadata,
    offerMetadata,
    updateMetadata,
    setPlaybackState,
    setPositionState,
    registerHandlers,
    clearHandlers,
  }
}
