import { computed, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, type RouteLocationRaw } from 'vue-router'
import { Search } from '@lucide/vue'
import { useAuth } from '@/features/auth/composables/useAuth'
import { api } from '@/lib/api'
import { chosenPhoneTabs, DEFAULT_PHONE_TABS, parsePhoneNav, PHONE_TAB_LIMIT, type PhoneNavPrefs } from '@/lib/phone-tabs'
import { SIDEBAR_SECTIONS } from './useSidebarSections'
import { useSidebarNav, type SidebarNavBadge, type SidebarNavSignal } from './useSidebarNav'

/** A place the phone tab bar can hold: a sidebar entry, a section's index page, or search. */
export interface PhoneTab {
  id: string
  label: string
  icon: Component
  /** A page; search has none and opens the command palette instead. */
  to: RouteLocationRaw | null
  isActive: boolean
  badge: SidebarNavBadge | null
  signal: SidebarNavSignal | null
}

/**
 * The phone tab bar: what can be a tab, the four she chose, and saving her choice. The choice is
 * its own user setting (`phoneNav`), next to the sidebar's, so an older app that rewrites the
 * sidebar layout leaves it alone.
 */
export function usePhoneTabs() {
  const { t } = useI18n()
  const route = useRoute()
  const { user, me } = useAuth()
  const { zones } = useSidebarNav()

  const catalogue = computed<PhoneTab[]>(() => {
    const entries = zones.value.flatMap((zone) =>
      zone.entries.map((entry) => ({
        id: entry.id,
        label: entry.label,
        icon: entry.icon,
        to: entry.to,
        isActive: entry.isActive,
        badge: entry.badge,
        signal: entry.signal,
      })),
    )
    const sections = SIDEBAR_SECTIONS.map((section) => ({
      id: section.id,
      label: t(section.copy.label),
      icon: section.icon,
      to: { name: section.indexRouteName } as RouteLocationRaw,
      isActive: route.name === section.indexRouteName || route.name === section.routeName,
      badge: null,
      signal: null,
    }))
    const search: PhoneTab = { id: 'search', label: t('common.search'), icon: Search, to: null, isActive: false, badge: null, signal: null }
    // Home first, then the places books live, search, and the rest in sidebar order.
    const home = entries.filter((entry) => entry.id === 'dashboard')
    const rest = entries.filter((entry) => entry.id !== 'dashboard')
    return [...home, ...sections, search, ...rest]
  })

  const prefs = computed<PhoneNavPrefs>(() => parsePhoneNav(user.value?.settings?.phoneNav))
  const enabled = computed(() => prefs.value.enabled)
  const tabs = computed<PhoneTab[]>(() => {
    const byId = new Map(catalogue.value.map((tab) => [tab.id, tab]))
    return chosenPhoneTabs(
      prefs.value,
      catalogue.value.map((tab) => tab.id),
    ).map((id) => byId.get(id)!)
  })

  async function save(next: PhoneNavPrefs) {
    if (!user.value) return
    const res = await api('/api/v1/users/me/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings: { phoneNav: { enabled: next.enabled, tabs: next.tabs.slice(0, PHONE_TAB_LIMIT) } } }),
    })
    if (res.ok) await me()
  }

  function setEnabled(value: boolean) {
    return save({ ...prefs.value, enabled: value })
  }

  function setTabs(ids: string[]) {
    return save({ ...prefs.value, tabs: ids })
  }

  function resetTabs() {
    return save({ ...prefs.value, tabs: [...DEFAULT_PHONE_TABS] })
  }

  return { catalogue, tabs, enabled, setEnabled, setTabs, resetTabs }
}
