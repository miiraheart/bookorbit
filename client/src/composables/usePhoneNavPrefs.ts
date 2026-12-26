import { computed } from 'vue'
import { toast } from 'vue-sonner'
import { i18n } from '@/i18n'
import { useAuth } from '@/features/auth/composables/useAuth'
import { api } from '@/lib/api'
import { parsePhoneNav, PHONE_TAB_LIMIT, type PhoneNavPrefs } from '@/lib/phone-tabs'

const SAVE_DEBOUNCE_MS = 400

let saveTimer: ReturnType<typeof setTimeout> | null = null
let saving: Promise<void> = Promise.resolve()
/** Saves scheduled or on their way; while none is, her settings are what the server holds. */
let unsettled = 0
/** Bumped on sign-out, so a save still on its way stays silent for whoever signs in next. */
let session = 0
/** What the server holds for this user, to go back to when a save fails. */
let lastSaved: { userId: number; prefs: PhoneNavPrefs } | null = null

function stored(prefs: PhoneNavPrefs): PhoneNavPrefs {
  return { enabled: prefs.enabled, tabs: prefs.tabs.slice(0, PHONE_TAB_LIMIT) }
}

function writeLocal(prefs: PhoneNavPrefs): void {
  const { user } = useAuth()
  if (!user.value) return
  // In place, as other settings do: replacing the user would re-run everything watching it.
  user.value.settings = { ...user.value.settings, phoneNav: stored(prefs) }
}

async function send(userId: number, asked: number): Promise<void> {
  const { user } = useAuth()
  if (asked !== session || user.value?.id !== userId) return
  const sending = parsePhoneNav(user.value?.settings?.phoneNav)
  let ok = false
  try {
    const res = await api('/api/v1/users/me/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings: { phoneNav: stored(sending) } }),
    })
    ok = res.ok
  } catch {
    ok = false
  }
  if (asked !== session || user.value?.id !== userId) return
  if (ok) {
    if (lastSaved?.userId === userId) lastSaved.prefs = sending
    return
  }
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
    unsettled -= 1
  }
  if (lastSaved?.userId === userId) writeLocal(lastSaved.prefs)
  toast.error(i18n.global.t('settings.appearance.layout.phoneTabs.saveError'))
}

/**
 * Her phone tab choice (`phoneNav` in her settings), changed at once on screen and saved shortly
 * after. Quick changes build on each other; one save runs at a time and sends the latest choice.
 */
export function usePhoneNavPrefs() {
  const { user } = useAuth()
  const prefs = computed<PhoneNavPrefs>(() => parsePhoneNav(user.value?.settings?.phoneNav))

  function update(next: PhoneNavPrefs): void {
    const userId = user.value?.id
    if (userId === undefined) return
    if (unsettled === 0 || lastSaved?.userId !== userId) lastSaved = { userId, prefs: prefs.value }
    writeLocal(next)
    if (saveTimer) clearTimeout(saveTimer)
    else unsettled += 1
    const asked = session
    saveTimer = setTimeout(() => {
      saveTimer = null
      saving = saving
        .then(() => send(userId, asked))
        .finally(() => {
          if (asked === session) unsettled -= 1
        })
    }, SAVE_DEBOUNCE_MS)
  }

  return { prefs, update }
}

/** On sign-out: a choice still waiting must not be sent as the next account. */
export function cancelPendingPhoneNavSave(): void {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  session += 1
  unsettled = 0
  lastSaved = null
}
