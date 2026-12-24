import { onMounted, onUnmounted, ref, watch, type Ref } from 'vue'
import type { AudiobookPlaybackState } from '@bookorbit/types'
import type { useAudioProgress } from './useAudioProgress'

const CHECK_INTERVAL_MS = 5_000
// A short pause is the same listening; after a longer one another device may have moved on.
const RESUME_CHECK_AFTER_MS = 30_000

type PlaybackProgress = Pick<ReturnType<typeof useAudioProgress>, 'checkForNewerState' | 'followState' | 'keepOwnPosition' | 'update' | 'flush'>

export interface NewerPlaybackOfferOptions {
  progress: PlaybackProgress
  isPlaying: Ref<boolean>
  here: () => { assetId: string; positionMs: number } | null
  localPercentage: () => number
  goTo: (state: AudiobookPlaybackState) => void
}

/**
 * A player left open, or paused for a while, would save its old place over the one another device
 * reached since. It asks the server on return to the tab and before resuming a long pause, and
 * when the server refuses a save, and lets the listener choose, as the book reader does.
 */
export function useNewerPlaybackOffer(options: NewerPlaybackOfferOptions) {
  const newerState = ref<AudiobookPlaybackState | null>(null)
  const localPercentage = ref(0)
  let lastCheckAt = 0
  let pausedAt: number | null = null

  watch(options.isPlaying, (playing) => {
    pausedAt = playing ? null : Date.now()
  })

  function offer(state: AudiobookPlaybackState) {
    if (newerState.value) return
    localPercentage.value = options.localPercentage()
    newerState.value = state
  }

  async function check(): Promise<boolean> {
    const newer = await options.progress.checkForNewerState(options.here()).catch(() => null)
    if (!newer) return false
    offer(newer)
    return true
  }

  async function handleReturn() {
    if (document.visibilityState !== 'visible' || newerState.value || options.isPlaying.value) return
    const now = Date.now()
    if (now - lastCheckAt < CHECK_INTERVAL_MS) return
    lastCheckAt = now
    await check()
  }

  /** False when the listener is being asked first. */
  async function beforeResume(): Promise<boolean> {
    if (newerState.value) return false
    if (pausedAt === null || Date.now() - pausedAt < RESUME_CHECK_AFTER_MS) return true
    lastCheckAt = Date.now()
    return !(await check())
  }

  function follow() {
    const state = newerState.value
    newerState.value = null
    if (!state) return
    options.progress.followState(state)
    options.goTo(state)
  }

  function stay() {
    const state = newerState.value
    newerState.value = null
    if (!state) return
    options.progress.keepOwnPosition(state)
    const here = options.here()
    if (!here) return
    options.progress.update(here.assetId, here.positionMs / 1000)
    options.progress.flush()
  }

  onMounted(() => {
    document.addEventListener('visibilitychange', handleReturn)
    window.addEventListener('pageshow', handleReturn)
    window.addEventListener('focus', handleReturn)
  })

  onUnmounted(() => {
    document.removeEventListener('visibilitychange', handleReturn)
    window.removeEventListener('pageshow', handleReturn)
    window.removeEventListener('focus', handleReturn)
  })

  return { newerState, localPercentage, offer, beforeResume, follow, stay }
}
