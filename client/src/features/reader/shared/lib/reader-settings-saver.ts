import { toast } from 'vue-sonner'
import { api } from '@/lib/api'
import { i18n } from '@/i18n'
import { sharedQueue, type PatchOp, type SaveOp } from './reader-settings-queue'
import type { ReaderSettingsStorage } from './reader-settings-storage'

/** Slider drags and quick taps settle into one request sent this long after the last change. */
export const SAVE_DELAY_MS = 300

/** How long opening a book waits for earlier saves before it reads the server anyway. */
export const PENDING_SAVE_WAIT_MS = 3_000

/** Waits before trying a failed save again: the last one repeats until the save goes through. */
const RETRY_DELAYS_MS = [5_000, 30_000, 120_000]
const MAX_RETRY_AFTER_MS = 10 * 60_000

/** A save that has not answered by then is given up and tried again: a hung request would hold every later save. */
export const REQUEST_TIMEOUT_MS = 30_000

type SendResult = { kind: 'saved' } | { kind: 'rejected' } | { kind: 'retry'; afterMs: number | null }

export interface ReaderSettingsSaver {
  patch: (set: Record<string, unknown>, unset?: string[]) => void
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

function retryAfterMs(res: Response): number | null {
  const header = res.headers?.get?.('Retry-After')
  if (!header) return null
  const seconds = Number(header)
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now()
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), MAX_RETRY_AFTER_MS) : null
}

// The defaults address takes no `unset`, so it is only sent when there is something to drop.
function patchBody(op: PatchOp) {
  return op.unset && op.unset.length > 0 ? { set: op.set, unset: op.unset } : { set: op.set }
}

// Sends only what changed.
//
// These used to PUT the whole object. PUT replaces the stored row, so a write from here threw
// away every field another client had set since this page loaded: the iOS reader owns the look
// fields and keeps the layout fields on the device, and a full snapshot from this tab silently
// reverted whatever it had just changed. PATCH merges field by field on the server, so two
// clients editing different fields no longer race over the whole row.
/** `signal`, also aborted once `ms` have passed; `done` stops the clock. */
function withTimeout(signal: AbortSignal, ms: number): { signal: AbortSignal; done: () => void } {
  const timed = new AbortController()
  const follow = () => timed.abort(signal.reason)
  if (signal.aborted) follow()
  else signal.addEventListener('abort', follow, { once: true })
  const timer = setTimeout(() => timed.abort(new DOMException('The save took too long', 'TimeoutError')), ms)
  return {
    signal: timed.signal,
    done: () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', follow)
    },
  }
}

async function send(path: string, op: SaveOp, keepalive: boolean, sessionSignal: AbortSignal): Promise<SendResult> {
  const { signal, done } = withTimeout(sessionSignal, REQUEST_TIMEOUT_MS)
  let res: Response
  try {
    res =
      op.kind === 'patch'
        ? await api(path, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patchBody(op)),
            keepalive,
            signal,
          })
        : await api(path, { method: 'DELETE', keepalive, signal })
  } catch {
    return { kind: 'retry', afterMs: null }
  } finally {
    done()
  }
  if (res.ok || (op.kind === 'delete' && res.status === 404)) return { kind: 'saved' }
  if (res.status >= 500 || res.status === 408 || res.status === 429) return { kind: 'retry', afterMs: retryAfterMs(res) }
  return { kind: 'rejected' }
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
  // A change made after the running line last read the queue: it is stored, but no timer was set for it.
  let changedWhileRunning = false
  let retryArmed = false

  // Another tab of the same account may add to the stored queue at any time, so it is read again before every step.
  const shared = sharedQueue(storage, key, storage.savesKey(path))
  // The change on its way when the storage refused to mark it so: only this tab knows it is pending.
  let sendingUnstored: SaveOp | null = null

  function schedule(delay: number) {
    clearTimeout(timer)
    if (alive()) timer = setTimeout(() => void flush(false), delay)
  }

  function retryLater(afterMs: number | null) {
    retryArmed = true
    // A server asking for less than the backoff (0, or a date this clock already passed) would be asked again at once.
    const delay = Math.max(afterMs ?? 0, RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length - 1)]!)
    failures++
    schedule(delay)
  }

  async function drain(keepalive: boolean): Promise<boolean> {
    let refused = false
    while (alive()) {
      const current = shared.read()
      changedWhileRunning = false
      // An op stored as on its way and found here is from a tab that closed before the answer came: it is sent again.
      const op = current.inFlight ?? current.queue[0]
      if (!op) {
        // Only changes too old to send are left: they come off the device, or the key would stay forever.
        if (storage.read(key) !== null) shared.write({ inFlight: null, queue: [] })
        return !refused
      }
      const marked = current.inFlight !== null || shared.write({ inFlight: op, queue: current.queue.slice(1) })
      const wasUnstored = !marked && current.stored === 0
      if (wasUnstored) {
        shared.takeUnstored()
        sendingUnstored = op
      }
      const result = await send(path, op, keepalive, signal)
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
    retryArmed = false
    running ??= exclusively(key, () => drain(keepalive)).finally(() => {
      running = null
      // A lock lets the line go a moment after its last read; a change in between is sent now.
      if (changedWhileRunning && !retryArmed) schedule(SAVE_DELAY_MS)
      changedWhileRunning = false
    })
    return running
  }

  async function flushAfterRunning(keepalive = false): Promise<boolean> {
    if (running) await running
    return flush(keepalive)
  }

  function change(op: SaveOp, delay: number) {
    if (!alive()) return
    revision++
    shared.add(op)
    if (running) changedWhileRunning = true
    else schedule(delay)
  }

  return {
    patch(set: Record<string, unknown>, unset: string[] = []) {
      const dropped = unset.filter((name) => !Object.hasOwn(set, name))
      if (Object.keys(set).length === 0 && dropped.length === 0) return
      const op: PatchOp =
        dropped.length > 0 ? { kind: 'patch', set: { ...set }, unset: dropped, at: Date.now() } : { kind: 'patch', set: { ...set }, at: Date.now() }
      change(op, SAVE_DELAY_MS)
    },
    remove() {
      change({ kind: 'delete', at: Date.now() }, 0)
    },
    flush: flushAfterRunning,
    flushBeforeRead() {
      let wait: ReturnType<typeof setTimeout> | undefined
      const gaveUp = new Promise<boolean>((resolve) => (wait = setTimeout(() => resolve(false), PENDING_SAVE_WAIT_MS)))
      return Promise.race([flushAfterRunning(), gaveUp]).finally(() => clearTimeout(wait))
    },
    pending() {
      const current = shared.read()
      return [current.inFlight, sendingUnstored, ...current.queue].filter((op): op is SaveOp => op !== null)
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
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void flushReaderSettingsSaves())
  window.addEventListener('pagehide', () => void flushReaderSettingsSaves(true))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushReaderSettingsSaves(true)
  })
}
