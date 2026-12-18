import { computed, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { useRouter } from 'vue-router'
import type { AuthorWork, AuthorWorksResult, BookRequestMediaKind, GoodreadsShelfRow } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { useRequestLanguageDefault } from '@/features/book-requests/composables/useRequestDestinationDefault'
import { requestGoodreadsBook } from '@/features/goodreads/api/goodreads.api'
import { useReadAlongAccess } from '@/features/goodreads/composables/useReadAlongAccess'
import { GOODREADS_MESSAGE_ROOT, installGoodreadsMessages } from '@/features/goodreads/i18n'
import { announceGoodreadsRequest, announceHeldRequest, joinedRequestId, settledOnShelf } from '@/features/goodreads/lib/requestToast'
import { errorMessage } from '@/lib/api-json'
import { fetchAuthorWorks, type AuthorWorksSource } from '../api/author-works.api'
import { installAuthorWorksMessages } from '../i18n'
import { toShelfRow } from '../lib/authorWorkRow'
import { useCanRequestBooks } from '@/features/book-requests/composables/useCanRequestBooks'

installGoodreadsMessages()
installAuthorWorksMessages()

/**
 * An author's works that are not in the library, most read first, with their requests. A list
 * that cannot be loaded is an empty one: the page it sits on never shows an error for it.
 */
export function useAuthorWorks(source: () => AuthorWorksSource | null) {
  const { t } = useI18n()
  const router = useRouter()
  const language = useRequestLanguageDefault()
  const readAlongAccess = useReadAlongAccess()
  const result = shallowRef<AuthorWorksResult | null>(null)
  const loading = ref(false)
  const showAll = ref(false)
  const requestingSlug = ref<string | null>(null)
  const readAlongRow = shallowRef<GoodreadsShelfRow | null>(null)
  let generation = 0
  let loadedKey: string | null = null

  const remote = computed(() => (result.value?.works ?? []).filter((work) => work.ownedBookIds.length === 0))
  const minorCount = computed(() => remote.value.filter((work) => work.minor).length)
  const visible = computed(() => (showAll.value ? remote.value : remote.value.filter((work) => !work.minor)))
  const canRequest = useCanRequestBooks()

  async function load(): Promise<void> {
    const mine = ++generation
    const target = source()
    const key = JSON.stringify(target)
    if (!target) {
      result.value = null
      loadedKey = null
      return
    }
    if (key !== loadedKey) result.value = null
    loading.value = true
    try {
      const next = await fetchAuthorWorks(target)
      if (mine !== generation) return
      result.value = next
      loadedKey = key
    } catch {
      if (mine === generation && key !== loadedKey) loadedKey = null
    } finally {
      if (mine === generation) loading.value = false
    }
  }

  async function request(work: AuthorWork, kind: BookRequestMediaKind, requestAnyway = false): Promise<void> {
    if (requestingSlug.value) return
    requestingSlug.value = work.slug
    try {
      const outcome = await requestGoodreadsBook(toShelfRow(work), language.resolveLanguage(null), kind, requestAnyway)
      announceGoodreadsRequest(
        t,
        {
          settled: settledOnShelf(outcome),
          message: t(`${GOODREADS_MESSAGE_ROOT}.requested`, { title: work.title }),
          again: requestAnyway ? null : () => void request(work, kind, true),
          joinedRequestId: joinedRequestId(outcome),
        },
        router,
      )
      await load()
    } catch (reason) {
      if (!announceHeldRequest(t, router, reason, requestAnyway ? null : () => void request(work, kind, true))) {
        toast.error(errorMessage(reason, 'goodreads.requestFailed'))
      }
    } finally {
      requestingSlug.value = null
    }
  }

  function openReadAlong(work: AuthorWork | null): void {
    readAlongRow.value = work ? toShelfRow(work) : null
  }

  function toggleShowAll(): void {
    showAll.value = !showAll.value
  }

  watch(
    () => JSON.stringify(source()),
    () => {
      showAll.value = false
      void load()
    },
    { immediate: true },
  )
  onMounted(() => void language.load())

  return reactive({
    result,
    loading,
    showAll,
    requestingSlug,
    readAlongRow,
    remote,
    minorCount,
    visible,
    canRequest,
    readAlongAccess,
    load,
    request,
    openReadAlong,
    toggleShowAll,
  })
}

export type AuthorWorksState = ReturnType<typeof useAuthorWorks>
