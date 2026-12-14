import { api } from '@/lib/api'
import { readerSettingsSaver, type SaveOp } from './reader-settings-saver'
import type { ReaderSettingsStorage } from './reader-settings-storage'

/** A server read that never throws: `null` data means the request failed and the local copy stands. */
export async function readRemote(path: string): Promise<{ data: Record<string, unknown> } | null> {
  try {
    const res = await api(path)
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

export interface ReaderSettingsScopeOptions<T> {
  storage: ReaderSettingsStorage
  /** Local storage key of this copy. */
  key: string
  /** Server address its changes are saved to. */
  path: string
  /** Returns the safe part of a stored value, or null when nothing usable is left. */
  sanitize: (raw: unknown) => T | null
}

/** One stored copy of reader settings (a book's changes, or the defaults of a format) kept in step with the server. */
export function readerSettingsScope<T extends object>({ storage, key, path, sanitize }: ReaderSettingsScopeOptions<T>) {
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

  /** Keeps `value` on this device and, with sync on, queues `patch` and the keys to drop for the server. */
  function change(value: T, patch: Record<string, unknown>, sync: boolean, unset: string[] = []) {
    store(value, !sync)
    if (sync) saver.patch(patch, unset)
  }

  function clear(sync: boolean) {
    store(null, false)
    if (sync) saver.remove()
  }

  /**
   * Merges what the server holds (`null` when it holds nothing) with changes not yet sent from this
   * device. Nothing on the server and nothing queued means a reset elsewhere, unless this copy was
   * made while sync was off: then it is sent up instead of dropped.
   */
  function reconcile(remote: unknown, local: T | null): T | null {
    const pending = saver.pending()
    if (remote === null && pending.length === 0 && local !== null && storage.isLocalOnly(key)) {
      saver.patch(local as Record<string, unknown>)
      store(local, false)
      return local
    }
    const merged = applyPending(remote, pending)
    const value = merged === null ? null : sanitize(merged)
    store(value, false)
    return value
  }

  return { readLocal, change, clear, reconcile, sendPending: saver.flush }
}
