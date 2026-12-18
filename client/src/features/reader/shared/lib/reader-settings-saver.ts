import { toast } from 'vue-sonner'
import { i18n } from '@/i18n'
import { sharedQueue, type PatchOp, type SaveOp } from './reader-settings-queue'
import { sendSaveOp } from './reader-settings-send'
import { forgetServerTime, serverNow } from './server-clock'
import type { ReaderSettingsStorage } from './reader-settings-storage'

/** Slider drags and quick taps settle into one request sent this long after the last change. */
export const SAVE_DELAY_MS = 300

/** How long opening a book waits for earlier saves before it reads the server anyway. */
export const PENDING_SAVE_WAIT_MS = 3_000

/** Waits before trying a failed save again: the last one repeats until the save goes through. */
const RETRY_DELAYS_MS = [5_000, 30_000, 120_000]

export interface ReaderSettingsSaver {
  /** `create` names keys of `set` this device created (a new custom page colour). */
  patch: (set: Record<string, unknown>, unset?: string[], create?: string[]) => void
  remove: () => void
  /** Sends everything queued, in order. Resolves false when something is still unsent or the server refused it. */
  flush: (keepalive?: boolean) => Promise<boolean>
  /** Like `flush`, but gives up waiting after `PENDING_SAVE_WAIT_MS`; what is unsent stays queued. */
  flushBeforeRead: () => Promise<boolean>
  /** What is not yet confirmed by the server, oldest first, the request on its way included. */
  pending: () => SaveOp[]
  /** Moves on every change and every answered save in this tab, so a server read made before it can tell it is out of date. */
  revision: () => number
  /** Moves on every write to the stored queue, from any tab. */
  saves: () => number
  /**
   * Called with what the server kept after a timed change, once nothing else is pending for this
   * address: a change the server dropped as older than one from elsewhere does not linger here.
   */
  onKept: (listener: (settings: Record<string, unknown> | null) => void) => () => void
}

const savers = new Map<string, ReaderSettingsSaver & { stop: () => void }>()
const sweptPrefixes = new Set<string>()
let session = 0
// Aborted at sign-out, so a save still waiting inside `api()` (a token refresh, a 401 retry) never goes out with the next account's session.
let sessionAbort = new AbortController()
let failureShown = false

function reportFailure() {
  if (failureShown) return
  failureShown = true
  toast.error(i18n.global.t('reader.toast.settingsSaveFailed'))
}

/** The last time given out on each clock, so two changes made in one millisecond keep their order. */
const lastStamp = { device: -Infinity, server: -Infinity }

/**
 * When a change is made, on the server's clock once it is known. Each time is later than the one
 * before it from this tab: a reset and a change made right after it in the same millisecond would
 * otherwise tie, and a tie goes to the reset.
 */
function stamp(): { at: number; serverClock?: true } {
  const { at: now, onDevice } = serverNow()
  const clock = onDevice ? 'device' : 'server'
  const at = Math.max(now, lastStamp[clock] + 1)
  lastStamp[clock] = at
  return onDevice ? { at } : { at, serverClock: true }
}

/** Tabs of one account share the stored queue, so only one of them sends from it at a time. */
function exclusively(key: string, work: () => Promise<boolean>): Promise<boolean> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  return locks ? locks.request(`bookorbit:${key}`, work) : work()
}

function createSaver(storage: ReaderSettingsStorage, path: string) {
  const key = storage.pendingKey(path)
  const born = session
  const signal = sessionAbort.signal
  const alive = () => born === session
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<boolean> | null = null
  let failures = 0
  let revision = 0

  // Another tab of the same account may add to the stored queue at any time, so it is read again before every step.
  const shared = sharedQueue(storage, key, storage.savesKey(path))
  // The change on its way when the storage refused to mark it so: only this tab knows it is pending.
  let sendingUnstored: SaveOp | null = null

  function schedule(delay: number) {
    clearTimeout(timer)
    if (alive()) timer = setTimeout(() => void flush(false), delay)
  }

  function retryLater(afterMs: number | null) {
    const delay = afterMs ?? RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length - 1)]!
    failures++
    schedule(delay)
  }

  async function drain(keepalive: boolean): Promise<boolean> {
    let refused = false
    while (alive()) {
      const current = shared.read()
      // An op stored as on its way and found here is from a tab that closed before the answer came: it is sent again.
      const op = current.inFlight ?? current.queue[0]
      if (!op) return !refused
      const marked = current.inFlight !== null || shared.write({ inFlight: op, queue: current.queue.slice(1) })
      const wasUnstored = !marked && current.stored === 0
      if (wasUnstored) {
        shared.takeUnstored()
        sendingUnstored = op
      }
      const result = await sendSaveOp(path, op, keepalive, signal)
      sendingUnstored = null
      if (result.kind === 'retry') {
        // Unmarked and still stored, it is first in the stored queue already.
        if (marked || wasUnstored) shared.putBack(op, wasUnstored)
        if (!alive()) return false
        reportFailure()
        retryLater(result.afterMs)
        return false
      }
      shared.settle(op)
      // A read made while this was on its way may hold the value from before it.
      revision++
      if (result.kind === 'saved' && result.kept !== undefined && pending().length === 0) for (const listener of keptListeners) listener(result.kept)
      failures = 0
      if (result.kind === 'rejected') {
        refused = true
        reportFailure()
      } else failureShown = false
    }
    return false
  }

  function flush(keepalive: boolean): Promise<boolean> {
    if (!alive()) return Promise.resolve(false)
    clearTimeout(timer)
    running ??= exclusively(key, () => drain(keepalive)).finally(() => {
      running = null
    })
    return running
  }

  async function flushAfterRunning(keepalive = false): Promise<boolean> {
    if (running) await running
    return flush(keepalive)
  }

  const keptListeners = new Set<(settings: Record<string, unknown> | null) => void>()

  function pending(): SaveOp[] {
    const current = shared.read()
    return [current.inFlight, sendingUnstored, ...current.queue].filter((op): op is SaveOp => op !== null)
  }

  function change(op: SaveOp, delay: number) {
    if (!alive()) return
    revision++
    shared.add(op)
    if (!running) schedule(delay)
  }

  return {
    patch(set: Record<string, unknown>, unset: string[] = [], create: string[] = []) {
      const dropped = unset.filter((name) => !Object.hasOwn(set, name))
      if (Object.keys(set).length === 0 && dropped.length === 0) return
      const created = create.filter((name) => Object.hasOwn(set, name))
      const op: PatchOp = {
        kind: 'patch',
        set: { ...set },
        ...(dropped.length > 0 ? { unset: dropped } : {}),
        ...(created.length > 0 ? { create: created } : {}),
        ...stamp(),
      }
      change(op, SAVE_DELAY_MS)
    },
    remove() {
      change({ kind: 'delete', ...stamp() }, 0)
    },
    flush: flushAfterRunning,
    flushBeforeRead() {
      let wait: ReturnType<typeof setTimeout> | undefined
      const gaveUp = new Promise<boolean>((resolve) => (wait = setTimeout(() => resolve(false), PENDING_SAVE_WAIT_MS)))
      return Promise.race([flushAfterRunning(), gaveUp]).finally(() => clearTimeout(wait))
    },
    pending,
    onKept(listener: (settings: Record<string, unknown> | null) => void) {
      keptListeners.add(listener)
      return () => keptListeners.delete(listener)
    },
    revision: () => revision,
    saves: shared.saves,
    stop: () => clearTimeout(timer),
  }
}

/** Moves when the save lines are reset, so a read started before cannot settle into a line made after. */
export function readerSettingsGeneration(): number {
  return session
}

/** One ordered save line per account and server address, shared by every screen that saves there. */
export function readerSettingsSaver(storage: ReaderSettingsStorage, path: string): ReaderSettingsSaver {
  const id = storage.pendingKey(path)
  let saver = savers.get(id)
  if (!saver) {
    saver = createSaver(storage, path)
    savers.set(id, saver)
  }
  return saver
}

/** Sends the changes left on this device for every address of the account, once per sign-in. */
export function sendLeftoverReaderSettings(storage: ReaderSettingsStorage): void {
  const marker = storage.pendingKey('')
  if (sweptPrefixes.has(marker)) return
  sweptPrefixes.add(marker)
  for (const path of storage.pendingPaths()) void readerSettingsSaver(storage, path).flush()
}

/** Sends every queued change now: before the page goes away, and when the network comes back. */
export function flushReaderSettingsSaves(keepalive = false): Promise<boolean[]> {
  return Promise.all([...savers.values()].map((saver) => saver.flush(keepalive)))
}

/**
 * Forgets every save line, at sign-out. What they still hold stays stored under the account that
 * made it, for its next sign-in: a line made before this call never sends again, so nothing queued
 * by one account goes out with the next account's session.
 */
export function resetReaderSettingsSavers(): void {
  session++
  sessionAbort.abort()
  sessionAbort = new AbortController()
  for (const saver of savers.values()) saver.stop()
  savers.clear()
  sweptPrefixes.clear()
  failureShown = false
  forgetServerTime()
  lastStamp.device = -Infinity
  lastStamp.server = -Infinity
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void flushReaderSettingsSaves())
  window.addEventListener('pagehide', () => void flushReaderSettingsSaves(true))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushReaderSettingsSaves(true)
  })
}
