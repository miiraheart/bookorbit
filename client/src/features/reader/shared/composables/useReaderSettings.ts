import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import { useAuth } from '@/features/auth/composables/useAuth'
import { i18n } from '@/i18n'
import { READER_GROUP_DEFAULTS, getFormatGroup, type ReaderFormatGroup, type ReaderSettings } from '@bookorbit/types'
import { sanitizeBookDelta, sanitizeDefaultSettings } from '../lib/sanitize-reader-settings'
import { readerSettingsStorage } from '../lib/reader-settings-storage'
import { readRemote, readerSettingsScope } from '../lib/reader-settings-scope'
import { withoutOldPresetPage } from '../../epub/lib/book-look'

const DEFAULTS_PATH = '/api/v1/reader/defaults'

function reportLoadFailure() {
  toast.error(i18n.global.t('reader.toast.settingsLoadFailed'))
}

function defaultsScope(userId: number | null, group: ReaderFormatGroup) {
  const storage = readerSettingsStorage(userId)
  return readerSettingsScope<ReaderSettings>({
    storage,
    key: storage.defaultKey(group),
    path: `${DEFAULTS_PATH}/${group}`,
    sanitize: (raw) => sanitizeDefaultSettings(group, raw),
  })
}

function bookScope(userId: number | null, group: ReaderFormatGroup, bookFileId: number) {
  const storage = readerSettingsStorage(userId)
  return readerSettingsScope<Partial<ReaderSettings>>({
    storage,
    key: storage.bookKey(bookFileId),
    path: `/api/v1/reader/preferences/${bookFileId}`,
    sanitize: (raw) => {
      const clean = sanitizeBookDelta(group, raw)
      return clean && Object.keys(clean).length > 0 ? clean : null
    },
  })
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
  const userId = () => user.value?.id ?? null
  const book = () => bookScope(userId(), group, bookFileId)
  const defaults = () => defaultsScope(userId(), group)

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

  function setBookDelta(value: Partial<ReaderSettings> | null) {
    bookDelta.value = value
    isCustomized.value = value !== null && Object.keys(value).length > 0
  }

  /** Never throws: when the server cannot be reached the book opens with what this device knows. */
  async function load() {
    setBookDelta(book().readLocal())
    defaultSettings.value = defaults().readLocal()
    if (syncEnabled.value) await syncFromDb()
  }

  async function syncFromDb() {
    const bookCopy = book()
    const defaultsCopy = defaults()
    await Promise.all([bookCopy.sendPending(), defaultsCopy.sendPending()])
    const [pref, all] = await Promise.all([readRemote(`/api/v1/reader/preferences/${bookFileId}`), readRemote(DEFAULTS_PATH)])
    if (!pref || !all) reportLoadFailure()
    if (pref) setBookDelta(bookCopy.reconcile(pref.data.settings ?? null, bookDelta.value))
    if (all) defaultSettings.value = defaultsCopy.reconcile(all.data[group] ?? null, defaultSettings.value)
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

  return {
    effective,
    bookDelta,
    isCustomized,
    load,
    updateBookSettings,
    resetBookSettings,
    updateDefaultSettings,
    updateAccountSettings,
    resetDefaultSettings,
  }
}

// -- Format default settings (used in the settings UI) --

export function useReaderDefaultSettings<T extends ReaderSettings>(format: string) {
  const group = getFormatGroup(format)
  const { user } = useAuth()

  const settings = ref<T | null>(null)
  const syncEnabled = computed(() => user.value?.settings?.syncReaderPreferences === true)
  const effective = computed<T>(() => (settings.value ?? READER_GROUP_DEFAULTS[group]) as T)
  const scope = () => defaultsScope(user.value?.id ?? null, group)

  /** Never throws: when the server cannot be reached the page shows what this device knows. */
  async function load() {
    const copy = scope()
    settings.value = copy.readLocal() as T | null
    if (!syncEnabled.value) return
    await copy.sendPending()
    const all = await readRemote(DEFAULTS_PATH)
    if (!all) {
      reportLoadFailure()
      return
    }
    settings.value = copy.reconcile(all.data[group] ?? null, settings.value) as T | null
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

  return { effective, load, update, reset }
}
