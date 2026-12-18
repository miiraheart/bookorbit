import { computed, getCurrentScope, onScopeDispose, ref } from 'vue'
import { toast } from 'vue-sonner'
import { useAuth } from '@/features/auth/composables/useAuth'
import { i18n } from '@/i18n'
import { READER_GROUP_DEFAULTS, getFormatGroup, type ReaderFormatGroup, type ReaderSettings } from '@bookorbit/types'
import { sanitizeBookDelta, sanitizeDefaultSettings } from '../lib/sanitize-reader-settings'
import { readerSettingsStorage } from '../lib/reader-settings-storage'
import { readRemote, readerSettingsScope } from '../lib/reader-settings-scope'
import { readerSettingsGeneration, sendLeftoverReaderSettings } from '../lib/reader-settings-saver'
import { withoutOldPresetPage } from '../../epub/lib/book-look'

const DEFAULTS_PATH = '/api/v1/reader/defaults'

function reportLoadFailure() {
  toast.error(i18n.global.t('reader.toast.settingsLoadFailed'))
}

interface Account {
  id: number | null
  sync: boolean
}

function defaultsScope(account: Account, group: ReaderFormatGroup) {
  const storage = readerSettingsStorage(account.id, account.sync)
  return readerSettingsScope<ReaderSettings>({
    storage,
    key: storage.defaultKey(group),
    path: `${DEFAULTS_PATH}/${group}`,
    sanitize: (raw) => sanitizeDefaultSettings(group, raw),
    localOnlyWins: false,
  })
}

function bookScope(account: Account, group: ReaderFormatGroup, bookFileId: number) {
  const storage = readerSettingsStorage(account.id, account.sync)
  return readerSettingsScope<Partial<ReaderSettings>>({
    storage,
    key: storage.bookKey(bookFileId),
    path: `/api/v1/reader/preferences/${bookFileId}`,
    sanitize: (raw) => {
      const clean = sanitizeBookDelta(group, raw)
      return clean && Object.keys(clean).length > 0 ? clean : null
    },
    localOnlyWins: true,
  })
}

/**
 * Takes the signed-in account and its save lines now; the returned check says whether both are still
 * current. Turning sync off and on again keeps the account but resets its save lines.
 */
function signedInAs(currentId: () => number | null) {
  return () => {
    const id = currentId()
    const generation = readerSettingsGeneration()
    return () => currentId() === id && readerSettingsGeneration() === generation
  }
}

/** Keeps following what the server kept after this screen's saves; the last follow is dropped when the screen goes. */
function serverCopies() {
  let stops: (() => void)[] = []
  const stop = () => {
    for (const unfollow of stops) unfollow()
    stops = []
  }
  if (getCurrentScope()) onScopeDispose(stop)
  return (follows: (() => void)[]) => {
    stop()
    stops = follows
  }
}

/** Before the first read with sync on, sends what this device still holds for any book or format of the account. */
function sendLeftovers(account: Account) {
  if (account.sync) sendLeftoverReaderSettings(readerSettingsStorage(account.id, account.sync))
}

/**
 * Brings the account defaults up to date: this device's copy and, with sync on, the server's. Returns
 * the copy to show, or undefined when the account changed meanwhile; `failed` when the server could
 * not be read. Never throws.
 */
async function pullDefaults(
  group: ReaderFormatGroup,
  copy: ReturnType<typeof defaultsScope>,
  account: Account,
  sameAccount: () => () => boolean,
  current: () => ReaderSettings | null,
): Promise<{ value: ReaderSettings | null; failed: boolean } | undefined> {
  if (!account.sync) return { value: copy.readLocal(), failed: false }
  const stillSignedIn = sameAccount()
  sendLeftovers(account)
  await copy.sendPending()
  if (!stillSignedIn()) return undefined
  const mark = copy.mark()
  const all = await readRemote(DEFAULTS_PATH)
  if (!stillSignedIn()) return undefined
  if (!all) return { value: current(), failed: true }
  return { value: copy.reconcile(all.data[group] ?? null, current(), mark), failed: false }
}

// -- Per-book settings (used inside the reader) --

export function useReaderSettings(bookFileId: number, format: string) {
  const group = getFormatGroup(format)
  const { user } = useAuth()

  // Only the fields the user explicitly changed for this book — not a full snapshot.
  const bookDelta = ref<Partial<ReaderSettings> | null>(null)
  const defaultSettings = ref<ReaderSettings | null>(null)
  const isCustomized = ref(false)

  const syncEnabled = computed(() => user.value?.settings?.syncReaderPreferences === true)
  const account = (): Account => ({ id: user.value?.id ?? null, sync: syncEnabled.value })
  const sameAccount = signedInAs(() => user.value?.id ?? null)
  const book = () => bookScope(account(), group, bookFileId)
  const defaults = () => defaultsScope(account(), group)

  // Merge order: hardcoded fallback → format defaults → per-book delta
  const effective = computed<ReaderSettings>(
    () =>
      ({
        ...(READER_GROUP_DEFAULTS[group] as ReaderSettings),
        ...(defaultSettings.value ?? undefined),
        // An old Dyslexia or ADHD preset left a light page on some books: it is not the reader's choice.
        ...((group === 'epub' ? withoutOldPresetPage(bookDelta.value) : bookDelta.value) ?? undefined),
      }) as ReaderSettings,
  )

  /** The account defaults alone, built-in values underneath: what a preset reads and replaces. */
  const accountDefaults = computed<ReaderSettings>(
    () => ({ ...(READER_GROUP_DEFAULTS[group] as ReaderSettings), ...(defaultSettings.value ?? undefined) }) as ReaderSettings,
  )

  /** The book's own keys the reader shows: an old preset page and the page-choice mark are not among them. */
  function shownKeys(value: Partial<ReaderSettings> | null): string[] {
    if (group !== 'epub') return Object.keys(value ?? {})
    return Object.keys(withoutOldPresetPage(value) ?? {}).filter((key) => key !== 'pageChosen')
  }

  function setBookDelta(value: Partial<ReaderSettings> | null) {
    bookDelta.value = value
    isCustomized.value = shownKeys(value).length > 0
  }

  const follow = serverCopies()

  /** Never throws: when the server cannot be reached the book opens with what this device knows. */
  async function load() {
    setBookDelta(book().readLocal())
    defaultSettings.value = defaults().readLocal()
    follow([book().onServerCopy(setBookDelta), defaults().onServerCopy((value) => (defaultSettings.value = value))])
    if (syncEnabled.value) await syncFromDb()
  }

  async function syncFromDb() {
    const bookCopy = book()
    const defaultsCopy = defaults()
    const stillSignedIn = sameAccount()
    sendLeftovers(account())
    await Promise.all([bookCopy.sendPending(), defaultsCopy.sendPending()])
    if (!stillSignedIn()) return
    const [bookMark, defaultsMark] = [bookCopy.mark(), defaultsCopy.mark()]
    const [pref, all] = await Promise.all([readRemote(`/api/v1/reader/preferences/${bookFileId}`), readRemote(DEFAULTS_PATH)])
    if (!stillSignedIn()) return
    if (!pref || !all) reportLoadFailure()
    if (pref) setBookDelta(bookCopy.reconcile(pref.data.settings ?? null, bookDelta.value, bookMark))
    if (all) defaultSettings.value = defaultsCopy.reconcile(all.data[group] ?? null, defaultSettings.value, defaultsMark)
  }

  // Merges only the changed field(s) into the existing delta — never saves a full snapshot.
  function updateBookSettings(patch: Partial<ReaderSettings>, unset: string[] = []) {
    const next = {
      ...(bookDelta.value ?? undefined),
      ...patch,
    } as Record<string, unknown>
    for (const key of unset) delete next[key]
    setBookDelta(next as Partial<ReaderSettings>)
    book().change(next as Partial<ReaderSettings>, patch, syncEnabled.value, unset)
  }

  function resetBookSettings() {
    setBookDelta(null)
    book().clear(syncEnabled.value)
  }

  function updateDefaultSettings(patch: Partial<ReaderSettings>) {
    const current = defaultSettings.value ?? READER_GROUP_DEFAULTS[group]
    const next = { ...current, ...patch } as ReaderSettings
    defaultSettings.value = next
    defaults().change(next, patch, syncEnabled.value)
  }

  // Read-along and focus aids follow the reader from book to book, so a change made in the reader
  // becomes the account default. A book that already pins the key keeps showing the new value too.
  function updateAccountSettings(patch: Partial<ReaderSettings>) {
    updateDefaultSettings(patch)
    const delta = bookDelta.value
    if (!delta) return
    const pinned = Object.fromEntries(Object.entries(patch).filter(([key]) => Object.hasOwn(delta, key))) as Partial<ReaderSettings>
    if (Object.keys(pinned).length > 0) updateBookSettings(pinned)
  }

  function resetDefaultSettings() {
    defaultSettings.value = null
    defaults().clear(syncEnabled.value)
  }

  /** Before a change worked out from the account defaults (a preset), so it starts from the latest copy. */
  async function refreshDefaults() {
    const pulled = await pullDefaults(group, defaults(), account(), sameAccount, () => defaultSettings.value)
    if (pulled) defaultSettings.value = pulled.value
  }

  return {
    effective,
    accountDefaults,
    bookDelta,
    isCustomized,
    load,
    updateBookSettings,
    resetBookSettings,
    updateDefaultSettings,
    updateAccountSettings,
    resetDefaultSettings,
    refreshDefaults,
  }
}

// -- Format default settings (used in the settings UI) --

export function useReaderDefaultSettings<T extends ReaderSettings>(format: string) {
  const group = getFormatGroup(format)
  const { user } = useAuth()

  const settings = ref<T | null>(null)
  const syncEnabled = computed(() => user.value?.settings?.syncReaderPreferences === true)
  const effective = computed<T>(() => (settings.value ?? READER_GROUP_DEFAULTS[group]) as T)
  const account = (): Account => ({ id: user.value?.id ?? null, sync: syncEnabled.value })
  const sameAccount = signedInAs(() => user.value?.id ?? null)
  const scope = () => defaultsScope(account(), group)

  const follow = serverCopies()

  /** Never throws: when the server cannot be reached the page shows what this device knows. */
  async function load() {
    const copy = scope()
    settings.value = copy.readLocal() as T | null
    follow([copy.onServerCopy((value) => (settings.value = value as T | null))])
    await refresh()
  }

  /** Brings the page up to date with the latest copy; also before a preset is worked out. */
  async function refresh(reportFailure = true) {
    const pulled = await pullDefaults(group, scope(), account(), sameAccount, () => settings.value)
    if (!pulled) return
    if (pulled.failed) {
      if (reportFailure) reportLoadFailure()
      return
    }
    settings.value = pulled.value as T | null
  }

  function update(patch: Partial<T>) {
    const next = { ...effective.value, ...patch } as T
    settings.value = next
    scope().change(next, patch, syncEnabled.value)
  }

  function reset() {
    settings.value = null
    scope().clear(syncEnabled.value)
    toast.success(i18n.global.t('reader.toast.settingsReset'))
  }

  return { effective, load, refresh, update, reset }
}
