import type { ReaderFormatGroup } from '@bookorbit/types'

/**
 * Reader settings kept on this device, one namespace per account, so a shared browser never shows
 * one reader's settings to another. Keys written before the namespace existed are handed once to
 * the first account that opens the reader, then removed. When that account has sync off they are
 * marked as never seen by the server, so turning sync on sends them up instead of dropping them.
 */
const LEGACY_KEY = /^reader:(book|default):/
const claimedBy = new Set<number>()

export interface ReaderSettingsStorage {
  /** The account's custom page colours, keyed by theme id. */
  customThemesKey: () => string
  bookKey: (bookFileId: number) => string
  defaultKey: (group: ReaderFormatGroup) => string
  /** Unsent changes for one server address, kept so a reload can still send them. */
  pendingKey: (path: string) => string
  /** Counts the writes to the unsent changes of one server address, from every tab. */
  savesKey: (path: string) => string
  /** Server addresses that have unsent changes kept on this device. */
  pendingPaths: () => string[]
  read: <T>(key: string) => T | null
  /** False when the device storage refused the write (private browsing, storage full). */
  write: (key: string, value: unknown) => boolean
  remove: (key: string) => void
  /** True when the copy under `key` was written while sync was off, so the server has never seen it. */
  isLocalOnly: (key: string) => boolean
  setLocalOnly: (key: string, localOnly: boolean) => void
}

function safely(action: () => void): boolean {
  try {
    action()
    return true
  } catch {
    // Private browsing or a full storage: the settings still apply for this visit.
    return false
  }
}

const localOnlyKey = (key: string) => `${key}:local-only`

function storedKeys(): string[] {
  const keys: string[] = []
  safely(() => {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key) keys.push(key)
    }
  })
  return keys
}

/** Copies an old value with its never-sent mark, both or neither, so a refused write is tried again on the next load. */
function copyLegacy(scoped: string, value: string, localOnly: boolean): boolean {
  const copied = safely(() => {
    localStorage.setItem(scoped, value)
    if (localOnly) localStorage.setItem(localOnlyKey(scoped), 'true')
  })
  if (!copied) safely(() => localStorage.removeItem(scoped))
  return copied
}

function claimLegacyKeys(userId: number, prefix: string, syncEnabled: boolean): void {
  if (claimedBy.has(userId)) return
  claimedBy.add(userId)
  safely(() => {
    for (const key of storedKeys().filter((stored) => LEGACY_KEY.test(stored))) {
      const scoped = `${prefix}${key.slice('reader:'.length)}`
      const value = localStorage.getItem(key)
      if (value !== null && localStorage.getItem(scoped) === null && !copyLegacy(scoped, value, !syncEnabled)) continue
      localStorage.removeItem(key)
    }
  })
}

export function readerSettingsStorage(userId: number | null, syncEnabled: boolean): ReaderSettingsStorage {
  const prefix = userId === null ? 'reader:signed-out:' : `reader:u${userId}:`
  if (userId !== null) claimLegacyKeys(userId, prefix, syncEnabled)
  const pendingPrefix = `${prefix}pending:`

  function read<T>(key: string): T | null {
    try {
      const raw = localStorage.getItem(key)
      return raw ? (JSON.parse(raw) as T) : null
    } catch {
      return null
    }
  }

  return {
    bookKey: (bookFileId) => `${prefix}book:${bookFileId}`,
    defaultKey: (group) => `${prefix}default:${group}`,
    customThemesKey: () => `${prefix}custom-themes`,
    pendingKey: (path) => `${pendingPrefix}${path}`,
    savesKey: (path) => `${prefix}saves:${path}`,
    pendingPaths: () => storedKeys().flatMap((key) => (key.startsWith(pendingPrefix) ? [key.slice(pendingPrefix.length)] : [])),
    read,
    write: (key, value) => safely(() => localStorage.setItem(key, JSON.stringify(value))),
    remove: (key) => safely(() => localStorage.removeItem(key)),
    isLocalOnly: (key) => read<boolean>(localOnlyKey(key)) === true,
    setLocalOnly: (key, localOnly) =>
      safely(() => (localOnly ? localStorage.setItem(localOnlyKey(key), 'true') : localStorage.removeItem(localOnlyKey(key)))),
  }
}
