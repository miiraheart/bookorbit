import { onUnmounted, ref, unref, type MaybeRef } from 'vue'
import { PROGRESS_SUPERSEDED_ERROR_CODE, type AudiobookManifestAsset, type AudiobookPlaybackState } from '@bookorbit/types'
import { api } from '@/lib/api'
import { createUuid } from '@/lib/uuid'

const SAVE_THROTTLE_MS = 5_000
// A position this close to the player's is the same place: nothing to offer.
const SAME_PLACE_MS = 5_000

export interface AudioProgressOptions {
  trackingEnabled?: MaybeRef<boolean>
  manifestRevision: MaybeRef<string>
  assets?: MaybeRef<Pick<AudiobookManifestAsset, 'assetId' | 'durationMs'>[]>
  onManifestStale?: () => void
  /** The server refused a save because another device holds a newer position; offer it. */
  onSuperseded?: (state: AudiobookPlaybackState) => void
}

interface PendingWrite {
  assetId: string
  positionMs: number
  capturedAt: string
  operationId: string
}

export function useAudioProgress(bookId: number, options: AudioProgressOptions) {
  const resumeAssetId = ref<string | null>(null)
  const resumePosition = ref(0)
  const revision = ref(0)
  const loaded = ref(false)
  const trackingEnabled = options.trackingEnabled ?? true
  const url = `/api/v1/audiobooks/${bookId}/playback-state`

  let pending: PendingWrite | null = null
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let saving = false
  let staleManifestRevision: string | null = null
  // The newest state this player started from, adopted or wrote. Unlike `revision`, a conflict
  // re-read does not move it: the server lets a save move the position back only when the player
  // says it saw the newer one, and a re-read the player then plays over is not seeing it.
  let seenRevision = 0

  function applyState(state: AudiobookPlaybackState | null) {
    revision.value = state?.revision ?? 0
    resumeAssetId.value = state?.assetId ?? null
    resumePosition.value = (state?.positionMs ?? 0) / 1000
  }

  function adoptState(state: AudiobookPlaybackState | null) {
    applyState(state)
    seenRevision = Math.max(seenRevision, state?.revision ?? 0)
  }

  async function fetchState(): Promise<AudiobookPlaybackState | null | undefined> {
    const res = await api(url)
    if (!res.ok) return undefined
    return (await res.json()) as AudiobookPlaybackState | null
  }

  async function load() {
    if (!unref(trackingEnabled)) {
      loaded.value = true
      return
    }
    const state = await fetchState()
    // Mark loaded regardless of response so callers can distinguish
    // "load attempted" from "load not yet called".
    loaded.value = true
    if (state !== undefined) adoptState(state)
  }

  /**
   * The server's position when another device moved it since this player last started from or
   * wrote it, and it is somewhere else. Nothing is asked while a save is on its way.
   */
  async function checkForNewerState(here: { assetId: string; positionMs: number } | null): Promise<AudiobookPlaybackState | null> {
    if (!unref(trackingEnabled) || saving || pending) return null
    const state = await fetchState().catch(() => undefined)
    if (!state || saving || pending || state.revision <= seenRevision) return null
    if (here && state.assetId === here.assetId && Math.abs(state.positionMs - here.positionMs) < SAME_PLACE_MS) {
      adoptState(state)
      return null
    }
    return state
  }

  /** The listener chose the newer position: the player moves there and saves nothing over it. */
  function followState(state: AudiobookPlaybackState) {
    pending = null
    adoptState(state)
  }

  /** The listener kept this player's place over the newer one, so its next save may go back. */
  function keepOwnPosition(state: AudiobookPlaybackState) {
    revision.value = Math.max(revision.value, state.revision)
    seenRevision = Math.max(seenRevision, state.revision)
  }

  function scheduleFlush() {
    if (saveTimer) return
    saveTimer = setTimeout(() => {
      saveTimer = null
      void flushIfDirty()
    }, SAVE_THROTTLE_MS)
  }

  function update(assetId: string, positionSeconds: number) {
    if (!unref(trackingEnabled)) return
    pending = {
      assetId,
      positionMs: Math.max(0, Math.round(positionSeconds * 1000)),
      capturedAt: new Date().toISOString(),
      operationId: createUuid(),
    }
    scheduleFlush()
  }

  function settle(write: PendingWrite) {
    if (pending === write) pending = null
  }

  function clampToAsset(write: PendingWrite): number {
    const durationMs = unref(options.assets)?.find((asset) => asset.assetId === write.assetId)?.durationMs
    return typeof durationMs === 'number' ? Math.min(write.positionMs, durationMs) : write.positionMs
  }

  async function flushIfDirty() {
    if (!unref(trackingEnabled)) return
    const write = pending
    if (write === null || saving) return
    const manifestRevision = unref(options.manifestRevision)
    // A 412 means this manifest is gone; hold the write until the view loads the new one.
    if (manifestRevision === staleManifestRevision) return
    const body = JSON.stringify({
      assetId: write.assetId,
      positionMs: clampToAsset(write),
      capturedAt: write.capturedAt,
      operationId: write.operationId,
      baseRevision: revision.value,
      manifestRevision,
      seenRevision,
    })
    saving = true
    try {
      const res = await api(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body,
      })
      if (res.ok) {
        adoptState(await res.json())
        settle(write)
      } else if (res.status === 409) {
        const superseded = await isSuperseded(res)
        const server = await fetchState()
        if (server === undefined) return
        if (superseded) {
          settle(write)
          applyState(server)
          if (server) options.onSuperseded?.(server)
          return
        }
        applyState(server)
        if (server && Date.parse(server.capturedAt) >= Date.parse(write.capturedAt)) settle(write)
      } else if (res.status === 412) {
        staleManifestRevision = manifestRevision
        options.onManifestStale?.()
      } else if (res.status < 500 && res.status !== 429) {
        settle(write)
      }
    } catch {
      // Network failure: keep the write and retry it with the same operationId.
    } finally {
      saving = false
      if (pending !== null && unref(options.manifestRevision) !== staleManifestRevision) scheduleFlush()
    }
  }

  async function isSuperseded(res: Response): Promise<boolean> {
    const body = (await res.json().catch(() => null)) as { errorCode?: unknown } | null
    return body?.errorCode === PROGRESS_SUPERSEDED_ERROR_CODE
  }

  function flush() {
    if (!unref(trackingEnabled)) return
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    void flushIfDirty()
  }

  onUnmounted(flush)

  return { resumeAssetId, resumePosition, revision, loaded, load, update, flush, checkForNewerState, followState, keepOwnPosition }
}
