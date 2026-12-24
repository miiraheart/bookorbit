import { computed, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { DISCOVER_GENRE_TABS, type DiscoverLanguageFilter, type DiscoverOverview, type DiscoverTabKey, type DiscoverTabPage } from '@bookorbit/types'
import { useAuth } from '@/features/auth/composables/useAuth'
import { fetchDiscoverOverview, fetchDiscoverTab } from '../api/discover.api'
import { installDiscoverMessages } from '../i18n'
import { discoverPageCache, pageKey } from '../lib/discoverPageCache'
import { useDiscoverRequest } from './useDiscoverRequest'
import { useDiscoverHidden } from './useDiscoverHidden'

installDiscoverMessages()

const LANGS: readonly DiscoverLanguageFilter[] = ['all', 'en', 'fr']

export function queryTab(value: unknown): DiscoverTabKey {
  return typeof value === 'string' && (value === 'all' || (DISCOVER_GENRE_TABS as readonly string[]).includes(value))
    ? (value as DiscoverTabKey)
    : 'all'
}

export function queryLang(value: unknown): DiscoverLanguageFilter {
  return LANGS.includes(value as DiscoverLanguageFilter) ? (value as DiscoverLanguageFilter) : 'all'
}

/**
 * The Discover page: its tabs, and the chosen tab's hero and shelves in the chosen language. Tab and
 * language live in the address, so "See all" and the back button come back to the same view. A newer
 * tab or language wins over a slower answer. The last answer for a tab paints at once, from this browser's
 * cache, and the fresh one replaces it when it comes.
 */
export function useDiscover() {
  const route = useRoute()
  const router = useRouter()
  const { user } = useAuth()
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
    const key = pageKey(tab.value, lang.value)
    const userId = user.value?.id ?? null
    const kept = quiet || userId === null ? null : discoverPageCache.page(userId, key)
    if (kept) page.value = kept
    if (!quiet && !kept) loading.value = true
    try {
      const next = await fetchDiscoverTab(tab.value, lang.value)
      if (mine !== generation) return
      page.value = next
      // Saved only for whoever is still signed in: an answer that comes back after a sign-out is never kept.
      if (userId !== null && user.value?.id === userId) discoverPageCache.savePage(userId, key, next)
      failed.value = false
    } catch {
      // A page painted from the cache stays on screen; only an empty page says it failed.
      if (mine === generation && !quiet && !kept) failed.value = true
    } finally {
      if (mine === generation) loading.value = false
    }
  }

  /** The overview and the tab are asked together; a kept overview lets the kept tab paint before either answers. */
  async function load(): Promise<void> {
    const userId = user.value?.id ?? null
    if (userId !== null) overview.value ??= discoverPageCache.overview(userId)
    loading.value = overview.value === null
    const tabLoad = loadTab()
    try {
      overview.value = await fetchDiscoverOverview()
      if (userId !== null && user.value?.id === userId) discoverPageCache.saveOverview(userId, overview.value)
    } catch {
      if (!overview.value) {
        failed.value = true
        loading.value = false
      }
      return
    }
    await tabLoad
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
