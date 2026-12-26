import { computed, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, type RouteLocationRaw } from 'vue-router'
import { Search } from '@lucide/vue'
import { useOutstandingRequestTotal } from '@/features/book-requests/composables/useOutstandingRequestTotal'
import { chosenPhoneTabs, DEFAULT_PHONE_TABS } from '@/lib/phone-tabs'
import { usePhoneNavPrefs } from './usePhoneNavPrefs'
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
  const outstandingRequestTotal = useOutstandingRequestTotal()
  const { zones } = useSidebarNav(() => outstandingRequestTotal.value)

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

  const { prefs, update } = usePhoneNavPrefs()
  const enabled = computed(() => prefs.value.enabled)
  const tabs = computed<PhoneTab[]>(() => {
    const byId = new Map(catalogue.value.map((tab) => [tab.id, tab]))
    return chosenPhoneTabs(
      prefs.value,
      catalogue.value.map((tab) => tab.id),
    ).map((id) => byId.get(id)!)
  })

  function setEnabled(value: boolean) {
    update({ ...prefs.value, enabled: value })
  }

  function setTabs(ids: string[]) {
    update({ ...prefs.value, tabs: ids })
  }

  function resetTabs() {
    update({ ...prefs.value, tabs: [...DEFAULT_PHONE_TABS] })
  }

  return { catalogue, tabs, enabled, setEnabled, setTabs, resetTabs }
}
