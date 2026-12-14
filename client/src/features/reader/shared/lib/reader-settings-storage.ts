import type { ReaderFormatGroup } from '@bookorbit/types'

/**
 * Reader settings kept on this device, one namespace per account, so a shared browser never shows
 * one reader's settings to another. Keys written before the namespace existed are handed once to
 * the first account that opens the reader, then removed.
 */
const LEGACY_KEY = /^reader:(book|default):/
const claimedBy = new Set<number>()

export interface ReaderSettingsStorage {
  bookKey: (bookFileId: number) => string
  defaultKey: (group: ReaderFormatGroup) => string
  /** Unsent changes for one server address, kept so a reload can still send them. */
  pendingKey: (path: string) => string
  read: <T>(key: string) => T | null
  write: (key: string, value: unknown) => void
  remove: (key: string) => void
  /** True when the copy under `key` was written while sync was off, so the server has never seen it. */
  isLocalOnly: (key: string) => boolean
  setLocalOnly: (key: string, localOnly: boolean) => void
}

function safely(action: () => void): void {
  try {
    action()
  } catch {
    // Private browsing or a full storage: the settings still apply for this visit.
  }
}

function claimLegacyKeys(userId: number, prefix: string): void {
  if (claimedBy.has(userId)) return
  claimedBy.add(userId)
  safely(() => {
    const legacy: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key && LEGACY_KEY.test(key)) legacy.push(key)
    }
    for (const key of legacy) {
      const scoped = `${prefix}${key.slice('reader:'.length)}`
      const value = localStorage.getItem(key)
      if (value !== null && localStorage.getItem(scoped) === null) localStorage.setItem(scoped, value)
      localStorage.removeItem(key)
    }
  })
}

export function readerSettingsStorage(userId: number | null): ReaderSettingsStorage {
  const prefix = userId === null ? 'reader:signed-out:' : `reader:u${userId}:`
  if (userId !== null) claimLegacyKeys(userId, prefix)
  const localOnlyKey = (key: string) => `${key}:local-only`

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
    pendingKey: (path) => `${prefix}pending:${path}`,
    read,
    write: (key, value) => safely(() => localStorage.setItem(key, JSON.stringify(value))),
    remove: (key) => safely(() => localStorage.removeItem(key)),
    isLocalOnly: (key) => read<boolean>(localOnlyKey(key)) === true,
    setLocalOnly: (key, localOnly) =>
      safely(() => (localOnly ? localStorage.setItem(localOnlyKey(key), 'true') : localStorage.removeItem(localOnlyKey(key)))),
  }
}
