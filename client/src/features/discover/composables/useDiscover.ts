import { computed, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { DISCOVER_GENRE_TABS, type DiscoverLanguageFilter, type DiscoverOverview, type DiscoverTabKey, type DiscoverTabPage } from '@bookorbit/types'
import { fetchDiscoverOverview, fetchDiscoverTab } from '../api/discover.api'
import { installDiscoverMessages } from '../i18n'
import { useDiscoverRequest } from './useDiscoverRequest'
import { useDiscoverHidden } from './useDiscoverHidden'

installDiscoverMessages()

const LANGS: readonly DiscoverLanguageFilter[] = ['all', 'en', 'fr']

export function queryTab(value: unknown): DiscoverTabKey {
  return typeof value === 'string' && (value === 'all' || (DISCOVER_GENRE_TABS as readonly string[]).includes(value)) ? (value as DiscoverTabKey) : 'all'
}

export function queryLang(value: unknown): DiscoverLanguageFilter {
  return LANGS.includes(value as DiscoverLanguageFilter) ? (value as DiscoverLanguageFilter) : 'all'
}

/**
 * The Discover page: its tabs, and the chosen tab's hero and shelves in the chosen language. Tab and
 * language live in the address, so "See all" and the back button come back to the same view. A newer
 * tab or language wins over a slower answer.
 */
export function useDiscover() {
  const route = useRoute()
  const router = useRouter()
  const overview = shallowRef<DiscoverOverview | null>(null)
  const page = shallowRef<DiscoverTabPage | null>(null)
  const loading = ref(true)
  const failed = ref(false)
  let generation = 0

  const tab = computed(() => queryTab(route.query.tab))
  const lang = computed(() => queryLang(route.query.lang))
  const tabs = computed(() => overview.value?.tabs ?? [])

  async function loadTab(quiet = false): Promise<void> {
    const mine = ++generation
    if (!quiet) loading.value = true
    try {
      const next = await fetchDiscoverTab(tab.value, lang.value)
      if (mine !== generation) return
      page.value = next
      failed.value = false
    } catch {
      if (mine === generation && !quiet) failed.value = true
    } finally {
      if (mine === generation) loading.value = false
    }
  }

  async function load(): Promise<void> {
    loading.value = true
    try {
      overview.value = await fetchDiscoverOverview()
    } catch {
      failed.value = true
      loading.value = false
      return
    }
    await loadTab()
  }

  /** The page frame alone, for the fill line while a pass runs; a failed read keeps the last one. */
  async function reloadOverview(): Promise<void> {
    overview.value = await fetchDiscoverOverview()
  }

  function setQuery(next: { tab?: DiscoverTabKey; lang?: DiscoverLanguageFilter }): void {
    const query = { ...route.query, ...next }
    if (query.tab === 'all') delete query.tab
    if (query.lang === 'all') delete query.lang
    void router.replace({ query })
  }

  function selectTab(key: DiscoverTabKey): void {
    if (key !== tab.value) setQuery({ tab: key })
  }

  function selectLanguage(next: DiscoverLanguageFilter): void {
    if (next !== lang.value) setQuery({ lang: next })
  }

  const requests = useDiscoverRequest(() => loadTab(true))

  const { version: hiddenVersion } = useDiscoverHidden()
  watch(hiddenVersion, () => {
    if (overview.value) void loadTab(true)
  })
  watch([tab, lang], () => {
    if (overview.value) void loadTab()
  })
  onMounted(() => void load())

  return reactive({
    overview,
    reloadOverview,
    page,
    tab,
    lang,
    tabs,
    loading,
    failed,
    requestingKey: requests.requestingKey,
    canRequest: requests.canRequest,
    load,
    loadTab,
    selectTab,
    selectLanguage,
    request: requests.request,
  })
}

export type DiscoverState = ReturnType<typeof useDiscover>
