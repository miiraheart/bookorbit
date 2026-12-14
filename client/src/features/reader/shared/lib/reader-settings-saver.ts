import { toast } from 'vue-sonner'
import type { ReaderPreferencePatchBody } from '@bookorbit/types'
import { api } from '@/lib/api'
import { i18n } from '@/i18n'
import type { ReaderSettingsStorage } from './reader-settings-storage'

/** `unset` lists keys to drop on the server; a key is never in both `set` and `unset`. */
export type PatchOp = { kind: 'patch'; set: Record<string, unknown>; unset?: string[] }
export type SaveOp = PatchOp | { kind: 'delete' }

/** Slider drags and quick taps settle into one request sent this long after the last change. */
export const SAVE_DELAY_MS = 300

type SendResult = 'saved' | 'retry' | 'rejected'

export interface ReaderSettingsSaver {
  patch: (set: Record<string, unknown>, unset?: string[]) => void
  remove: () => void
  /** Sends everything queued, in order. Resolves false when something is still unsent. */
  flush: () => Promise<boolean>
  /** What is queued and not yet confirmed by the server, oldest first. */
  pending: () => SaveOp[]
}

const savers = new Map<string, ReaderSettingsSaver>()
let failureShown = false

function reportFailure() {
  if (failureShown) return
  failureShown = true
  toast.error(i18n.global.t('reader.toast.settingsSaveFailed'))
}

// Sends only what changed.
//
// These used to PUT the whole object. PUT replaces the stored row, so a write from here threw
// away every field another client had set since this page loaded: the iOS reader owns the look
// fields and keeps the layout fields on the device, and a full snapshot from this tab silently
// reverted whatever it had just changed. PATCH merges field by field on the server, so two
// clients editing different fields no longer race over the whole row.
async function send(path: string, op: SaveOp): Promise<SendResult> {
  let res: Response
  try {
    res =
      op.kind === 'patch'
        ? await api(path, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patchBody(op)),
          })
        : await api(path, { method: 'DELETE' })
  } catch {
    return 'retry'
  }
  if (res.ok || (op.kind === 'delete' && res.status === 404)) return 'saved'
  return res.status >= 500 || res.status === 408 || res.status === 429 ? 'retry' : 'rejected'
}

// The defaults address takes no `unset`, so it is only sent when there is something to drop.
function patchBody(op: PatchOp): ReaderPreferencePatchBody {
  return op.unset && op.unset.length > 0 ? { set: op.set, unset: op.unset } : { set: op.set }
}

/** One patch with the effect of `older` then `newer`: the newer word on a key wins, whether it sets or drops it. */
export function mergePatches(older: PatchOp, newer: PatchOp): PatchOp {
  const newerUnset = newer.unset ?? []
  const set = { ...older.set }
  for (const key of newerUnset) delete set[key]
  Object.assign(set, newer.set)
  const unset = [...new Set([...(older.unset ?? []), ...newerUnset])].filter((key) => !Object.hasOwn(newer.set, key))
  return unset.length > 0 ? { kind: 'patch', set, unset } : { kind: 'patch', set }
}

/** Puts an op that could not be sent back in front, under any newer change to the same fields. */
function requeue(queue: SaveOp[], op: SaveOp): SaveOp[] {
  const [next, ...rest] = queue
  if (op.kind === 'delete' || !next) return [op, ...queue]
  if (next.kind === 'delete') return queue
  return [mergePatches(op, next), ...rest]
}

function createSaver(storage: ReaderSettingsStorage, path: string): ReaderSettingsSaver {
  const pendingKey = storage.pendingKey(path)
  let queue: SaveOp[] = storage.read<SaveOp[]>(pendingKey) ?? []
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<boolean> | null = null

  function persist() {
    if (queue.length > 0) storage.write(pendingKey, queue)
    else storage.remove(pendingKey)
  }

  function schedule(delay: number) {
    clearTimeout(timer)
    timer = setTimeout(() => void flush(), delay)
  }

  async function drain(): Promise<boolean> {
    while (queue.length > 0) {
      const [op, ...rest] = queue
      queue = rest
      const result = await send(path, op!)
      if (result === 'retry') {
        queue = requeue(queue, op!)
        persist()
        reportFailure()
        return false
      }
      persist()
      if (result === 'rejected') reportFailure()
      else failureShown = false
    }
    return true
  }

  function flush(): Promise<boolean> {
    clearTimeout(timer)
    running ??= drain().finally(() => {
      running = null
    })
    return running
  }

  return {
    patch(set, unset = []) {
      if (Object.keys(set).length === 0 && unset.length === 0) return
      const op = mergePatches({ kind: 'patch', set: {} }, { kind: 'patch', set, unset })
      const last = queue.at(-1)
      if (last?.kind === 'patch') queue = [...queue.slice(0, -1), mergePatches(last, op)]
      else queue = [...queue, op]
      persist()
      if (!running) schedule(SAVE_DELAY_MS)
    },
    remove() {
      queue = [{ kind: 'delete' }]
      persist()
      if (!running) schedule(0)
    },
    async flush() {
      if (running) await running
      return flush()
    },
    pending: () => [...queue],
  }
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

/** Sends every queued change now: before the page goes away, and when the network comes back. */
export function flushReaderSettingsSaves(): Promise<boolean[]> {
  return Promise.all([...savers.values()].map((saver) => saver.flush()))
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void flushReaderSettingsSaves())
  window.addEventListener('pagehide', () => void flushReaderSettingsSaves())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushReaderSettingsSaves()
  })
}
