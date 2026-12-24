import type { ReaderFormatGroup } from '@bookorbit/types'

/**
 * Reader settings kept on this device, one namespace per account, so a shared browser never shows
 * one reader's settings to another. Keys written before the namespace existed are handed once to
 * the first account that opens the reader, then removed. They are marked as never seen by the
 * server, so they are sent up instead of dropped. When that account already syncs, they may be older
 * than what the server holds, so the server's copy wins when it has one.
 */
const LEGACY_KEY = /^reader:(book|default):/
const claimedBy = new Set<number>()

export interface ReaderSettingsStorage {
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
  /** True for a never-seen copy the server's own copy overrides when it has one (old keys an account that syncs left). */
  serverWins: (key: string) => boolean
  /** Marks the copy as never seen, keeping a `serverWins` mark it already has, or clears the mark. */
  setLocalOnly: (key: string, localOnly: boolean) => void
}

/** The never-seen mark of a copy the server's own copy overrides. */
const SERVER_WINS = 'server-wins'
type LocalOnlyMark = true | typeof SERVER_WINS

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
function copyLegacy(scoped: string, value: string, mark: LocalOnlyMark): boolean {
  const copied = safely(() => {
    localStorage.setItem(scoped, value)
    localStorage.setItem(localOnlyKey(scoped), JSON.stringify(mark))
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
      if (value !== null && localStorage.getItem(scoped) === null && !copyLegacy(scoped, value, syncEnabled ? SERVER_WINS : true)) continue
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
    pendingKey: (path) => `${pendingPrefix}${path}`,
    savesKey: (path) => `${prefix}saves:${path}`,
    pendingPaths: () => storedKeys().flatMap((key) => (key.startsWith(pendingPrefix) ? [key.slice(pendingPrefix.length)] : [])),
    read,
    write: (key, value) => safely(() => localStorage.setItem(key, JSON.stringify(value))),
    remove: (key) => safely(() => localStorage.removeItem(key)),
    isLocalOnly: (key) => {
      const mark = read<unknown>(localOnlyKey(key))
      return mark === true || mark === SERVER_WINS
    },
    serverWins: (key) => read<unknown>(localOnlyKey(key)) === SERVER_WINS,
    setLocalOnly: (key, localOnly) =>
      safely(() => {
        if (!localOnly) localStorage.removeItem(localOnlyKey(key))
        else if (read<unknown>(localOnlyKey(key)) !== SERVER_WINS) localStorage.setItem(localOnlyKey(key), 'true')
      }),
  }
}
