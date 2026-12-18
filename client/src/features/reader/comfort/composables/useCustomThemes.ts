import { computed, ref } from 'vue'
import { CUSTOM_THEMES_MAX, isCustomReaderTheme, type CustomReaderTheme } from '@bookorbit/types'
import { useAuth } from '@/features/auth/composables/useAuth'
import { readRemote, readerSettingsScope } from '../../shared/lib/reader-settings-scope'
import { readerSettingsStorage } from '../../shared/lib/reader-settings-storage'

const PATH = '/api/v1/reader/custom-themes'

type ThemeMap = Record<string, CustomReaderTheme>

/** The list keyed by id; a theme saved without its id (a change on its way) takes the key as its id. */
function sanitizeThemes(raw: unknown): ThemeMap | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const themes: ThemeMap = {}
  for (const [id, value] of Object.entries(raw)) {
    const theme = typeof value === 'object' && value !== null ? { ...(value as object), id } : null
    if (isCustomReaderTheme(theme)) themes[id] = theme
  }
  return themes
}

function contentOf({ id: _id, ...content }: CustomReaderTheme) {
  return content
}

/** One list per signed-in account, shared by the reader panel, the mini player and the settings page. */
const byId = ref<ThemeMap>({})
const unsaved = ref<CustomReaderTheme[]>([])
/** Added here and not yet seen in a copy from the server. */
const createdHere = new Set<string>()
let account: string | null = null
let unfollow: (() => void) | null = null

export function resetCustomThemes() {
  unfollow?.()
  unfollow = null
  account = null
  byId.value = {}
  unsaved.value = []
  createdHere.clear()
}

/**
 * The account's custom page colours, one row per theme on the server, merged by id so two devices
 * editing the list keep both changes. A theme the server refused (the limit was reached elsewhere)
 * stays listed as not saved instead of disappearing.
 */
export function useCustomThemes() {
  const { user } = useAuth()
  const sync = () => user.value?.settings?.syncReaderPreferences === true

  function scope() {
    const storage = readerSettingsStorage(user.value?.id ?? null, sync())
    return readerSettingsScope<ThemeMap>({
      storage,
      key: storage.customThemesKey(),
      path: PATH,
      sanitize: sanitizeThemes,
      localOnlyWins: false,
      createsKeys: true,
    })
  }

  // The server answers once nothing is waiting, so a theme created here that it does not list was refused.
  function adoptServerCopy(value: ThemeMap | null) {
    const kept = value ?? {}
    for (const id of [...createdHere]) {
      createdHere.delete(id)
      const theme = byId.value[id]
      if (!kept[id] && theme) unsaved.value = [...unsaved.value.filter((item) => item.id !== id), theme]
    }
    byId.value = kept
  }

  function forAccount() {
    const key = `${user.value?.id ?? 'signed-out'}:${sync()}`
    if (account === key) return
    resetCustomThemes()
    account = key
    const copy = scope()
    byId.value = copy.readLocal() ?? {}
    unfollow = copy.onServerCopy(adoptServerCopy)
  }

  /** Never throws: when the server cannot be reached the list is what this device knows. */
  async function load() {
    forAccount()
    if (!sync()) return
    const copy = scope()
    await copy.sendPending()
    const mark = copy.mark()
    const remote = await readRemote(PATH)
    if (!remote) return
    const list = Array.isArray(remote.data.themes) ? (remote.data.themes as unknown[]).filter(isCustomReaderTheme) : []
    byId.value = copy.reconcile(Object.fromEntries(list.map((theme) => [theme.id, theme])), byId.value, mark) ?? {}
  }

  function save(next: ThemeMap, set: ThemeMap, unset: string[] = [], create: string[] = []) {
    byId.value = next
    const content = Object.fromEntries(Object.entries(set).map(([id, theme]) => [id, contentOf(theme)]))
    scope().change(next, content, sync(), unset, create)
  }

  function add(theme: CustomReaderTheme) {
    forAccount()
    if (sync()) createdHere.add(theme.id)
    unsaved.value = unsaved.value.filter((item) => item.id !== theme.id)
    save({ ...byId.value, [theme.id]: theme }, { [theme.id]: theme }, [], [theme.id])
  }

  function edit(theme: CustomReaderTheme) {
    forAccount()
    save({ ...byId.value, [theme.id]: theme }, { [theme.id]: theme })
  }

  function remove(id: string) {
    forAccount()
    createdHere.delete(id)
    const next = { ...byId.value }
    delete next[id]
    save(next, {}, [id])
    // A slot is free again: a theme that was refused for lack of one is sent once more.
    const [waiting] = unsaved.value
    if (waiting && Object.keys(next).length < CUSTOM_THEMES_MAX) add(waiting)
  }

  function discardUnsaved(id: string) {
    unsaved.value = unsaved.value.filter((item) => item.id !== id)
  }

  forAccount()
  const themes = computed(() => Object.values(byId.value))
  return { themes, unsaved: computed(() => unsaved.value), load, add, edit, remove, discardUnsaved }
}
