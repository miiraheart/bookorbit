import { computed, onMounted, reactive, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import type { BookRequestMediaKind, DiscoverItem, DiscoverLanguageFilter, DiscoverOverview, DiscoverTabKey, DiscoverTabPage } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { useRequestLanguageDefault } from '@/features/book-requests/composables/useRequestDestinationDefault'
import { requestGoodreadsBook } from '@/features/goodreads/api/goodreads.api'
import { GOODREADS_MESSAGE_ROOT, installGoodreadsMessages } from '@/features/goodreads/i18n'
import { announceGoodreadsRequest, announceHeldRequest, joinedRequestId, settledOnShelf } from '@/features/goodreads/lib/requestToast'
import { errorMessage } from '@/lib/api-json'
import { fetchDiscoverOverview, fetchDiscoverTab } from '../api/discover.api'
import { installDiscoverMessages } from '../i18n'
import { goodreadsBookUrl } from '../lib/discoverItem'

installGoodreadsMessages()
installDiscoverMessages()

/**
 * The Discover page: its tabs, the chosen tab's featured pick and rows in the chosen language, and
 * requests filed the way the Goodreads page files them. A newer tab or language wins over a slower answer.
 */
export function useDiscover() {
  const { t } = useI18n()
  const router = useRouter()
  const { hasPermission } = usePermissions()
  const language = useRequestLanguageDefault()
  const overview = shallowRef<DiscoverOverview | null>(null)
  const page = shallowRef<DiscoverTabPage | null>(null)
  const tab = ref<DiscoverTabKey>('all')
  const lang = ref<DiscoverLanguageFilter>('all')
  const loading = ref(true)
  const failed = ref(false)
  const requestingKey = ref<string | null>(null)
  let generation = 0

  const canRequest = computed(() => hasPermission('book_request_access'))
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

  function selectTab(key: DiscoverTabKey): void {
    if (key === tab.value) return
    tab.value = key
    void loadTab()
  }

  function selectLanguage(next: DiscoverLanguageFilter): void {
    if (next === lang.value) return
    lang.value = next
    void loadTab()
  }

  async function request(item: DiscoverItem, kind: BookRequestMediaKind, requestAnyway = false): Promise<void> {
    if (requestingKey.value) return
    requestingKey.value = item.key
    try {
      const outcome = await requestGoodreadsBook(item, item.language ?? language.resolveLanguage(null), kind, requestAnyway)
      announceGoodreadsRequest(t, {
        settled: settledOnShelf(outcome),
        message: t(`${GOODREADS_MESSAGE_ROOT}.requested`, { title: item.title }),
        again: requestAnyway ? null : () => void request(item, kind, true),
        joinedRequestId: joinedRequestId(outcome),
      }, router)
      await loadTab(true)
    } catch (reason) {
      if (!announceHeldRequest(t, router, reason, requestAnyway ? null : () => void request(item, kind, true))) {
        toast.error(errorMessage(reason, 'goodreads.requestFailed'))
      }
    } finally {
      requestingKey.value = null
    }
  }

  /** A book known to be on the shelf opens its page; any other, even a possible copy, opens on Goodreads. */
  function open(item: DiscoverItem): void {
    const bookId = item.bookIds[0]
    if (bookId !== undefined) void router.push({ name: 'book-detail', params: { bookId } })
    else window.open(goodreadsBookUrl(item), '_blank', 'noopener,noreferrer')
  }

  onMounted(() => {
    void language.load()
    void load()
  })

  return reactive({ overview, page, tab, lang, tabs, loading, failed, requestingKey, canRequest, load, loadTab, selectTab, selectLanguage, request, open })
}

export type DiscoverState = ReturnType<typeof useDiscover>
