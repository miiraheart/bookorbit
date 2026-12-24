import { ref } from 'vue'
import { Howl } from 'howler'
import { refreshAccessToken } from '@/lib/api'

export interface AudioFile {
  assetId: string
  format: string
  durationMs: number | null
}

const RECOVERY_COOLDOWN_MS = 5_000

function serveUrl(bookId: number, assetId: string): string {
  return `/api/v1/audiobooks/${bookId}/assets/${assetId}/content`
}

export function useAudioQueue(bookId: number, files: AudioFile[], onFileEnd: (assetId: string) => void) {
  const currentIndex = ref(0)
  const isPlaying = ref(false)
  /** What the listener asked for: true while a file still loads, when `isPlaying` is not yet. */
  const playRequested = ref(false)
  const currentPosition = ref(0)
  const duration = ref(0)
  const loadError = ref<string | null>(null)

  // Only the active Howl and its immediate neighbours are kept alive.
  const howls = new Map<string, Howl>()

  // Pending seek to apply when the current Howl finishes loading.
  let pendingSeek: number | null = null
  // Howls told to play that have not reported back. Howler 2.2.4 queues any call made in that time and
  // may never run it, so none is made: the latest request is applied once the sound starts.
  const starting = new WeakSet<Howl>()
  let seekOnStart: number | null = null
  // A Howl that failed to load never plays again: the next visit or press builds a new one.
  const failed = new WeakSet<Howl>()
  let recoveryPending = false
  let destroyed = false
  let activationEpoch = 0
  let playbackRate = 1
  let playbackVolume = 1
  let lastRecoveryAt: number | null = null

  function buildHowl(index: number, allowRecovery = true): Howl {
    const file = files[index]!
    const fmt = file.format?.toLowerCase() ?? 'm4b'
    let recovering = false
    const howl = new Howl({
      src: [serveUrl(bookId, file.assetId)],
      format: [fmt],
      html5: true,
      preload: false,
      rate: playbackRate,
      volume: playbackVolume,
      onend() {
        starting.delete(howl)
        if (recoveryPending || destroyed || howls.get(file.assetId) !== howl) return
        playRequested.value = false
        onFileEnd(file.assetId)
      },
      onplay() {
        starting.delete(howl)
        if (destroyed || howls.get(file.assetId) !== howl) return
        if (index !== currentIndex.value) {
          howl.stop()
          return
        }
        if (recoveryPending) return
        if (!playRequested.value) howl.pause()
        applyWaiting(howl)
        isPlaying.value = playRequested.value
      },
      onplayerror() {
        starting.delete(howl)
        if (recoveryPending || destroyed || howls.get(file.assetId) !== howl || index !== currentIndex.value) return
        // Howler takes a refused sound back to its start.
        seekOnStart = currentPosition.value
        playRequested.value = false
        isPlaying.value = false
      },
      onpause() {
        if (index === currentIndex.value) isPlaying.value = false
      },
      onstop() {
        if (index === currentIndex.value) isPlaying.value = false
      },
      onload() {
        allowRecovery = true
        if (destroyed || index !== currentIndex.value || howls.get(file.assetId) !== howl) return
        recoveryPending = false
        duration.value = howl.duration()
        applyPendingSeek(howl)
        if (playRequested.value) startHowl(howl)
      },
      onloaderror(_id: number, err: unknown) {
        starting.delete(howl)
        failed.add(howl)
        if (index !== currentIndex.value || howls.get(file.assetId) !== howl || destroyed || recovering) return
        isPlaying.value = false
        const message = typeof err === 'string' ? err : 'Failed to load audio file'
        if (!allowRecovery || (lastRecoveryAt !== null && Date.now() - lastRecoveryAt < RECOVERY_COOLDOWN_MS)) {
          recoveryPending = false
          playRequested.value = false
          loadError.value = message
          return
        }
        allowRecovery = false
        lastRecoveryAt = Date.now()
        recovering = true
        recoveryPending = true
        const epoch = activationEpoch
        void refreshAccessToken()
          .then(() => {
            if (destroyed || epoch !== activationEpoch || index !== currentIndex.value || howls.get(file.assetId) !== howl) return
            howl.unload()
            howls.delete(file.assetId)
            const retry = buildHowl(index, false)
            howls.set(file.assetId, retry)
            pendingSeek = currentPosition.value
            seekOnStart = null
            retry.load()
          })
          .catch(() => {
            if (destroyed || epoch !== activationEpoch || index !== currentIndex.value || howls.get(file.assetId) !== howl) return
            recoveryPending = false
            playRequested.value = false
            loadError.value = message
          })
          .finally(() => {
            recovering = false
          })
      },
    })
    return howl
  }

  function startHowl(howl: Howl) {
    if (starting.has(howl) || howl.playing()) return
    if (seekOnStart !== null) howl.seek(seekOnStart)
    seekOnStart = null
    starting.add(howl)
    howl.play()
  }

  function applyWaiting(howl: Howl) {
    if (howl.rate() !== playbackRate) howl.rate(playbackRate)
    if (howl.volume() !== playbackVolume) howl.volume(playbackVolume)
    const seconds = seekOnStart
    seekOnStart = null
    if (seconds !== null) seekLoaded(howl, seconds)
  }

  function seekLoaded(howl: Howl, seconds: number) {
    if (starting.has(howl) || seekOnStart !== null) {
      seekOnStart = seconds
      return
    }
    // Howler plays a sounding file again after a seek, without a play event: started here instead, so
    // that a call made while the new place buffers is held like any other.
    const wasPlaying = howl.playing()
    if (wasPlaying) howl.pause()
    howl.seek(seconds)
    if (wasPlaying) startHowl(howl)
  }

  function applyPendingSeek(howl: Howl) {
    if (pendingSeek === null) return
    seekLoaded(howl, pendingSeek)
    currentPosition.value = pendingSeek
    pendingSeek = null
  }

  function getOrCreate(index: number): Howl {
    const file = files[index]!
    if (!howls.has(file.assetId)) {
      howls.set(file.assetId, buildHowl(index))
    }
    return howls.get(file.assetId)!
  }

  function dropFailed(index: number) {
    const { assetId } = files[index]!
    const howl = howls.get(assetId)
    if (!howl || !failed.has(howl)) return
    howl.unload()
    howls.delete(assetId)
  }

  function evictDistant(activeIndex: number) {
    for (const [assetId, howl] of howls) {
      const idx = files.findIndex((f) => f.assetId === assetId)
      if (Math.abs(idx - activeIndex) > 1) {
        howl.stop()
        howl.unload()
        howls.delete(assetId)
      }
    }
  }

  function activateIndex(index: number, positionSeconds = 0) {
    const clamped = Math.max(0, Math.min(index, files.length - 1))
    if (clamped !== currentIndex.value) {
      const prev = howls.get(files[currentIndex.value]!.assetId)
      if (prev && !starting.has(prev)) prev.stop()
      currentIndex.value = clamped
      isPlaying.value = false
      pendingSeek = null
      seekOnStart = null
      activationEpoch++
      recoveryPending = false
    }

    // While its access is renewed, the recovery replaces the file itself.
    if (!recoveryPending) dropFailed(clamped)
    const howl = getOrCreate(clamped)
    if (clamped + 1 < files.length) getOrCreate(clamped + 1)
    if (clamped - 1 >= 0) getOrCreate(clamped - 1)
    evictDistant(clamped)

    loadError.value = null
    duration.value = (files[clamped]!.durationMs ?? 0) / 1000
    currentPosition.value = positionSeconds

    if (howl.state() === 'loaded' || starting.has(howl)) {
      duration.value = howl.duration()
      pendingSeek = null
      seekLoaded(howl, positionSeconds)
    } else {
      pendingSeek = positionSeconds
      if (howl.state() === 'unloaded') howl.load()
    }
  }

  function currentHowl(): Howl | undefined {
    const assetId = files[currentIndex.value]?.assetId
    return assetId !== undefined ? howls.get(assetId) : undefined
  }

  /** A file still loading starts from its load event, once it is at its place. */
  function play() {
    if (loadError.value) activateIndex(currentIndex.value, currentPosition.value)
    const h = currentHowl()
    if (!h) return
    playRequested.value = true
    if (recoveryPending) return
    if (h.state() === 'loaded') {
      // Howler reports a load a moment after the file counts as loaded.
      applyPendingSeek(h)
      startHowl(h)
    } else if (h.state() === 'unloaded') h.load()
  }

  function pause() {
    playRequested.value = false
    const h = currentHowl()
    if (h && !starting.has(h)) h.pause()
  }

  function seek(seconds: number) {
    const h = currentHowl()
    if (!h) return
    const fileDurationMs = files[currentIndex.value]?.durationMs
    const fileDur = fileDurationMs === null || fileDurationMs === undefined ? null : fileDurationMs / 1000
    const upper = duration.value || (fileDur != null ? fileDur : Infinity)
    const s = Math.max(0, Math.min(seconds, upper))
    if (h.state() === 'loaded' || starting.has(h)) {
      pendingSeek = null
      seekLoaded(h, s)
    } else pendingSeek = s
    currentPosition.value = s
  }

  function position(): number {
    if (loadError.value || recoveryPending || seekOnStart !== null) return currentPosition.value
    const h = currentHowl()
    if (!h) return currentPosition.value
    const p = h.seek()
    if (typeof p === 'number' && Number.isFinite(p)) currentPosition.value = p
    return currentPosition.value
  }

  function setSpeed(rate: number) {
    playbackRate = rate
    for (const h of howls.values()) if (!starting.has(h)) h.rate(rate)
  }

  function setVolume(vol: number) {
    playbackVolume = vol
    for (const h of howls.values()) if (!starting.has(h)) h.volume(vol)
  }

  function goToAsset(assetId: string, positionSeconds = 0) {
    const idx = files.findIndex((f) => f.assetId === assetId)
    if (idx === -1) return
    activateIndex(idx, positionSeconds)
  }

  function nextFile() {
    if (currentIndex.value < files.length - 1) activateIndex(currentIndex.value + 1, 0)
  }

  function prevFile() {
    if (currentIndex.value > 0) activateIndex(currentIndex.value - 1, 0)
  }

  function destroy() {
    destroyed = true
    playRequested.value = false
    recoveryPending = false
    for (const h of howls.values()) {
      h.stop()
      h.unload()
    }
    howls.clear()
  }

  return {
    currentIndex,
    isPlaying,
    playRequested,
    currentPosition,
    duration,
    loadError,
    files,
    activateIndex,
    play,
    pause,
    seek,
    position,
    setSpeed,
    setVolume,
    goToAsset,
    nextFile,
    prevFile,
    destroy,
  }
}
