import { api } from '@/lib/api'
import { readerSettingsSaver } from './reader-settings-saver'
import { learnServerTime } from './server-clock'
import type { SaveOp } from './reader-settings-queue'
import type { ReaderSettingsStorage } from './reader-settings-storage'

/** A server read that never throws: `null` data means the request failed and the local copy stands. */
export async function readRemote(path: string): Promise<{ data: Record<string, unknown> } | null> {
  try {
    // Timed from when the request leaves, after any token refresh, to measure the server clock.
    let leftAt = Date.now()
    const res = await api(path, { headersAtSend: () => ((leftAt = Date.now()), {}) })
    learnServerTime(res, leftAt, Date.now())
    if (!res.ok) return null
    const data: unknown = await res.json()
    return { data: typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {} }
  } catch {
    return null
  }
}

function applyPending(base: unknown, ops: SaveOp[]): unknown {
  let value = base
  for (const op of ops) {
    if (op.kind === 'delete') {
      value = null
      continue
    }
    const next: Record<string, unknown> = { ...(typeof value === 'object' && value !== null ? value : {}) }
    for (const key of op.unset ?? []) delete next[key]
    value = { ...next, ...op.set }
  }
  return value
}

/** Taken before a server read, to tell later whether anything was saved meanwhile. */
interface ReadMark {
  revision: number
  saves: number
}

export interface ReaderSettingsScopeOptions<T> {
  storage: ReaderSettingsStorage
  /** Local storage key of this copy. */
  key: string
  /** Server address its changes are saved to. */
  path: string
  /** Returns the safe part of a stored value, or null when nothing usable is left. */
  sanitize: (raw: unknown) => T | null
  /**
   * What happens to a copy made while sync was off when the server already holds one. A book's
   * copy only holds what the reader chose, so it is laid over the server's and sent up. A copy of
   * the defaults holds every field, chosen or not, so the server's copy is kept.
   */
  localOnlyWins: boolean
  /**
   * Keys are things this device creates (custom page colours, keyed by id): a copy made while sync
   * was off sends up only the keys the server lacks, as created, and takes the server copy of the others.
   */
  createsKeys?: boolean
}

/** One stored copy of reader settings (a book's changes, or the defaults of a format) kept in step with the server. */
export function readerSettingsScope<T extends object>({
  storage,
  key,
  path,
  sanitize,
  localOnlyWins,
  createsKeys = false,
}: ReaderSettingsScopeOptions<T>) {
  const saver = readerSettingsSaver(storage, path)

  function store(value: T | null, localOnly: boolean) {
    if (value === null) storage.remove(key)
    else storage.write(key, value)
    storage.setLocalOnly(key, value !== null && localOnly)
  }

  function readLocal(): T | null {
    const raw = storage.read<unknown>(key)
    if (raw === null) return null
    const clean = sanitize(raw)
    if (!clean) storage.remove(key)
    else if (JSON.stringify(raw) !== JSON.stringify(clean)) storage.write(key, clean)
    return clean
  }

  /**
   * Keeps `value` on this device and, with sync on, queues `patch` and the keys to drop for the
   * server. A copy the server has never seen is sent whole, or the row this change creates there
   * would later replace it, and stays marked so until a server read merges it.
   */
  function change(value: T, patch: Record<string, unknown>, sync: boolean, unset: string[] = [], create: string[] = []) {
    const unseen = storage.isLocalOnly(key)
    store(value, !sync || unseen)
    if (!sync) return
    if (!unseen) saver.patch(patch, unset, create)
    else saver.patch(value as Record<string, unknown>, unset, createsKeys ? Object.keys(value) : create)
  }

  function clear(sync: boolean) {
    store(null, false)
    if (sync) saver.remove()
  }

  /**
   * Merges what the server holds (`null` when it holds nothing) with changes not yet sent from this
   * device. Nothing on the server and nothing queued means a reset elsewhere, unless this copy was
   * made while sync was off: then it is sent up instead of dropped (see `localOnlyWins`). When anything
   * was saved since `since` (from `mark()`, taken before the read), the read may be older than this
   * device and is left unused: a change made here keeps `local`, a save from another tab brings the
   * copy that tab stored.
   */
  function reconcile(remote: unknown, local: T | null, since: ReadMark): T | null {
    if (saver.revision() !== since.revision) return local
    if (saver.saves() !== since.saves) return readLocal()
    const pending = saver.pending()
    if (createsKeys && local !== null && storage.isLocalOnly(key)) {
      const server = (applyPending(remote, pending) ?? {}) as Record<string, unknown>
      const missing = Object.fromEntries(Object.entries(local).filter(([id]) => !Object.hasOwn(server, id)))
      if (Object.keys(missing).length > 0) saver.patch(missing, [], Object.keys(missing))
      const merged = sanitize({ ...missing, ...server })
      store(merged, false)
      return merged
    }
    if (local !== null && storage.isLocalOnly(key) && (remote === null || localOnlyWins)) {
      const merged = remote === null ? local : sanitize({ ...(applyPending(remote, pending) as object), ...local })
      saver.patch(local as Record<string, unknown>)
      store(merged, false)
      return merged
    }
    const merged = applyPending(remote, pending)
    const value = merged === null ? null : sanitize(merged)
    store(value, false)
    return value
  }

  const mark = (): ReadMark => ({ revision: saver.revision(), saves: saver.saves() })

  /**
   * Follows what the server kept after this device's timed changes: stored here as the server's copy
   * and handed to `listener`, so a change the server dropped as older does not stay on screen.
   */
  function onServerCopy(listener: (value: T | null) => void): () => void {
    return saver.onKept((kept) => {
      const value = kept === null ? null : sanitize(kept)
      store(value, false)
      listener(value)
    })
  }

  return { readLocal, change, clear, reconcile, mark, onServerCopy, sendPending: () => saver.flushBeforeRead() }
}
