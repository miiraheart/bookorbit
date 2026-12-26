import { computed, ref } from 'vue'
import { i18n } from '@/i18n'
import { getValidToken } from '@/lib/api'
import { registerAudioFocusOwner, requestAudioFocus } from '@/lib/audio-focus'
import type { FoliateMediaOverlay } from '@/features/reader/epub/composables/useFoliate'
import { useTtsMediaSession } from '@/features/tts/composables/useTtsMediaSession'
import { useTtsSleepTimer } from '@/features/tts/composables/useTtsSleepTimer'
import type { TtsCurrentBook } from '@/features/tts/lib/tts-state'
import { narrationTimeLeft, type MediaOverlayClock } from '../lib/media-overlay-clock'
import { keepMediaSignIn, MEDIA_SIGN_IN_MARGIN_MS } from '@/features/reader/shared/lib/media-sign-in'

const MIN_RATE = 0.5
const MAX_RATE = 4.0
const RATE_STEP = 0.25
const SKIP_SECONDS = 10

export type MediaOverlayErrorCode = 'blocked' | 'load' | 'playback'
const ERROR_CODES: readonly MediaOverlayErrorCode[] = ['blocked', 'load', 'playback']

export interface MediaOverlaySessionOptions {
  /** The narration length the server measured for the file, used when the book gives no total. */
  durationSeconds?: number | null
  /** The chapter title of a narrated fragment, for the lock screen. */
  chapterTitle?: (fragment: string) => Promise<string | null>
}

const isActive = ref(false)
const isPlaying = ref(false)
const hasEnded = ref(false)
const rate = ref(1.0)
const volume = ref(1.0)
const currentBook = ref<TtsCurrentBook | null>(null)
const errorCode = ref<MediaOverlayErrorCode | null>(null)
const ERROR_MESSAGE_KEYS: Record<MediaOverlayErrorCode, string> = {
  blocked: 'reader.narration.errors.blocked',
  load: 'reader.narration.errors.load',
  playback: 'reader.narration.error',
}
const error = computed(() => (errorCode.value ? i18n.global.t(ERROR_MESSAGE_KEYS[errorCode.value]) : null))
// The SMIL text fragment being narrated, e.g. ".../chap02.xhtml#sentence14" or, for a book narrated
// word by word, ".../chap02.xhtml#chap02-s14-w3". Used to persist + resume the exact place.
const currentFragment = ref<string | null>(null)
// The sentence around it: its sentence `<seq>` target, or the fragment itself when the book narrates
// whole sentences.
const currentSentenceFragment = ref<string | null>(null)
const currentSectionIndex = ref<number | null>(null)
const clock = ref<MediaOverlayClock | null>(null)
// From the start of a session until the audio first says where it stands, or that it cannot.
const awaitingClock = ref(false)
const fallbackDuration = ref<number | null>(null)
const timeLeft = computed(() => narrationTimeLeft(clock.value, rate.value, fallbackDuration.value))

let instance: FoliateMediaOverlay | null = null
let listeners: AbortController | null = null
let sessionOptions: MediaOverlaySessionOptions = {}
let metadataSection: number | null = null
// The sleep timer a session had when the book ended, so starting again after the end brings it back.
let timerAtEnd: number | null = null
// Grows with every command from the player, so a tap on the text made before one can be dropped.
let transportCount = 0

const mediaSession = useTtsMediaSession()

function pause() {
  transportCount++
  if (!instance) return
  instance.pause()
  isPlaying.value = false
  mediaSession.setPlaybackState('paused')
}

function resume() {
  transportCount++
  if (!instance || hasEnded.value) return
  instance.unlock()
  requestAudioFocus('media-overlay')
  errorCode.value = null
  if (instance.resume() === false) return
  isPlaying.value = true
  mediaSession.setPlaybackState('playing')
}

function stop() {
  if (instance) instance.stop()
  listeners?.abort()
  listeners = null
  instance = null
  isActive.value = false
  isPlaying.value = false
  hasEnded.value = false
  currentBook.value = null
  currentFragment.value = null
  currentSentenceFragment.value = null
  currentSectionIndex.value = null
  clock.value = null
  awaitingClock.value = false
  fallbackDuration.value = null
  errorCode.value = null
  sessionOptions = {}
  metadataSection = null
  timerAtEnd = null
  mediaSession.setPlaybackState('none')
  mediaSession.setPositionState(null)
  mediaSession.clearHandlers()
  sleepTimer.cancelTimer()
}

const sleepTimer = useTtsSleepTimer(pause)

// A streamed narration file is fetched with the session cookie while it plays (screen off too) and
// after a pause while the page is on screen.
keepMediaSignIn(isActive, () => getValidToken({ minValidityMs: MEDIA_SIGN_IN_MARGIN_MS }), isPlaying)

// Another player taking the speakers pauses narration even while it is still loading, so a load
// that finishes later cannot start it alongside that player.
registerAudioFocusOwner('media-overlay', () => {
  if (instance) pause()
})

// Once per section: the lookup reads the section's document again, too costly for every sentence.
function refreshMetadata(fragment: string, section: number) {
  const book = currentBook.value
  const titleOf = sessionOptions.chapterTitle
  if (!book || !titleOf || section === metadataSection) return
  metadataSection = section
  void titleOf(fragment)
    .catch(() => null)
    .then((title) => {
      if (currentBook.value === book && metadataSection === section) mediaSession.updateMetadata(book, title)
    })
}

function onHighlight(e: Event) {
  const detail = (e as CustomEvent<{ text?: unknown; sentence?: unknown; sectionIndex?: unknown }>).detail
  const section = detail?.sectionIndex
  currentSectionIndex.value = Number.isInteger(section) && (section as number) >= 0 ? (section as number) : null
  if (typeof detail?.text !== 'string') return
  // Narration reached a place, so a load error from an earlier move is over (a paused move sends no 'playing').
  errorCode.value = null
  currentFragment.value = detail.text
  currentSentenceFragment.value = typeof detail.sentence === 'string' ? detail.sentence : detail.text
  if (currentSectionIndex.value !== null) refreshMetadata(detail.text, currentSectionIndex.value)
}

function onStateChange(e: Event) {
  const state = (e as CustomEvent<{ state?: string }>).detail?.state
  if (state === 'playing') {
    isPlaying.value = true
    hasEnded.value = false
    errorCode.value = null
    mediaSession.setPlaybackState('playing')
    return
  }
  isPlaying.value = false
  mediaSession.setPlaybackState('paused')
  hasEnded.value = state === 'ended'
  if (state === 'ended') {
    timerAtEnd = sleepTimer.activeMinutes.value
    sleepTimer.cancelTimer()
  }
}

function onError(e: Event) {
  const code = (e as CustomEvent<{ code?: unknown }>).detail?.code
  errorCode.value = ERROR_CODES.includes(code as MediaOverlayErrorCode) ? (code as MediaOverlayErrorCode) : 'playback'
  isPlaying.value = false
  mediaSession.setPlaybackState('paused')
}

function setClock(value: MediaOverlayClock | null) {
  clock.value = value
  awaitingClock.value = false
}

function onProgress(e: Event) {
  sleepTimer.checkExpiry()
  const detail = (e as CustomEvent<MediaOverlayClock | null>).detail
  setClock(detail)
  mediaSession.setPositionState(detail ? { duration: detail.duration, position: detail.position, playbackRate: rate.value } : null)
}

function attach(mo: FoliateMediaOverlay) {
  listeners = new AbortController()
  const { signal } = listeners
  mo.addEventListener('highlight', onHighlight, { signal })
  mo.addEventListener('statechange', onStateChange, { signal })
  mo.addEventListener('error', onError, { signal })
  mo.addEventListener('progress', onProgress, { signal })
}

// A move of the open session: it keeps its audio, speed, lock screen controls and sleep timer. A move
// that stays paused leaves the speakers to whoever has them.
function continueAt<T>(moveFn: () => T, sounds = true): T {
  if (sounds) requestAudioFocus('media-overlay')
  errorCode.value = null
  if (hasEnded.value && timerAtEnd) sleepTimer.startTimer(timerAtEnd)
  timerAtEnd = null
  return moveFn()
}

function skipBy(seconds: number) {
  transportCount++
  const mo = instance
  if (!mo || (hasEnded.value && seconds > 0)) return
  void continueAt(() => mo.seekBy(seconds), isPlaying.value)
}

export function useMediaOverlay() {
  function nextSentence() {
    transportCount++
    instance?.next()
  }

  function prevSentence() {
    transportCount++
    instance?.prev()
  }

  function skipBack() {
    skipBy(-SKIP_SECONDS)
  }

  function skipForward() {
    skipBy(SKIP_SECONDS)
  }

  /** Moves the open session to a place on the page; null when no session is open. */
  function moveTo(moveFn: () => Promise<boolean>): Promise<boolean> | null {
    if (!instance || !isActive.value) return null
    return continueAt(moveFn)
  }

  function transportMark() {
    return transportCount
  }

  /** Lets `mo` play later without a tap. Call it synchronously from the tap, before anything is awaited. */
  function prime(mo: FoliateMediaOverlay | null) {
    mo?.unlock()
  }

  // `mo` is the foliate MediaOverlay instance (view.mediaOverlay) and `startFn` calls its `start`.
  // A session already running on `mo` moves to the new place and keeps its audio, speed, lock
  // screen controls and sleep timer; anything else starts a new session.
  function start<T>(mo: FoliateMediaOverlay, startFn: () => T, book: TtsCurrentBook, options: MediaOverlaySessionOptions = {}): T {
    transportCount++
    if (instance === mo && isActive.value) return continueAt(startFn)

    stop()
    requestAudioFocus('media-overlay')
    openSession(mo, book, options, true)
    return startFn()
  }

  /**
   * Opens a session paused at a place, with no sound and without taking the speakers from another
   * player, so the player shows as soon as a book with narration opens. False when a session is
   * already open or opened meanwhile, or nothing is narrated from there.
   */
  async function cue(mo: FoliateMediaOverlay, cueFn: () => Promise<boolean>, book: TtsCurrentBook, options: MediaOverlaySessionOptions = {}) {
    if (isActive.value) return false
    // The player shows only once the place is known, and never over a session opened meanwhile.
    const mark = transportCount
    const cued = await cueFn()
    if (!cued || isActive.value || transportCount !== mark) return false
    openSession(mo, book, options, false)
    setClock(mo.place())
    mediaSession.setPlaybackState('paused')
    return true
  }

  function openSession(mo: FoliateMediaOverlay, book: TtsCurrentBook, options: MediaOverlaySessionOptions, playing: boolean) {
    instance = mo
    currentBook.value = book
    sessionOptions = options
    fallbackDuration.value = options.durationSeconds ?? null
    awaitingClock.value = true
    isActive.value = true
    isPlaying.value = playing

    mo.setRate(rate.value)
    mo.setVolume(volume.value)
    attach(mo)

    mediaSession.setMetadata(book)
    mediaSession.registerHandlers({
      play: resume,
      pause,
      previoustrack: prevSentence,
      nexttrack: nextSentence,
      stop,
    })
  }

  function toggle() {
    transportCount++
    if (!instance) return
    if (isPlaying.value) pause()
    else resume()
  }

  function setRate(newRate: number) {
    const clamped = Math.min(MAX_RATE, Math.max(MIN_RATE, newRate))
    rate.value = clamped
    instance?.setRate(clamped)
  }

  function setVolume(newVolume: number) {
    const clamped = Math.min(1, Math.max(0, newVolume))
    volume.value = clamped
    instance?.setVolume(clamped)
  }

  function increaseRate() {
    setRate(Math.round((rate.value + RATE_STEP) * 100) / 100)
  }

  function decreaseRate() {
    setRate(Math.round((rate.value - RATE_STEP) * 100) / 100)
  }

  return {
    isActive,
    isPlaying,
    hasEnded,
    rate,
    volume,
    currentBook,
    currentFragment,
    currentSentenceFragment,
    currentSectionIndex,
    timeLeft,
    awaitingClock,
    error,
    errorCode,
    sleepTimer,
    prime,
    start,
    cue,
    toggle,
    pause,
    resume,
    stop,
    nextSentence,
    prevSentence,
    skipBack,
    skipForward,
    moveTo,
    transportMark,
    setRate,
    setVolume,
    increaseRate,
    decreaseRate,
  }
}
