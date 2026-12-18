import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import type { BookRequestMediaKind, DiscoverItem } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { useRequestLanguageDefault } from '@/features/book-requests/composables/useRequestDestinationDefault'
import { requestGoodreadsBook } from '@/features/goodreads/api/goodreads.api'
import { GOODREADS_MESSAGE_ROOT, installGoodreadsMessages } from '@/features/goodreads/i18n'
import { announceGoodreadsRequest, announceHeldRequest, joinedRequestId, settledOnShelf } from '@/features/goodreads/lib/requestToast'
import { errorMessage } from '@/lib/api-json'
import { useCanRequestBooks } from '@/features/book-requests/composables/useCanRequestBooks'

installGoodreadsMessages()

/**
 * Requests filed the way the Goodreads page files them, in the book's language when a feed claimed
 * one, else the user's default. A copy that may already be on the shelf holds the request and offers
 * "request anyway"; nothing is ever asked anyway on its own.
 */
export function useDiscoverRequest(afterRequest: () => Promise<void> | void) {
  const { t } = useI18n()
  const router = useRouter()
  const language = useRequestLanguageDefault()
  const requestingKey = ref<string | null>(null)
  const canRequest = useCanRequestBooks()

  async function request(item: DiscoverItem, kind: BookRequestMediaKind, requestAnyway = false): Promise<void> {
    if (requestingKey.value) return
    requestingKey.value = item.key
    try {
      const outcome = await requestGoodreadsBook(item, item.language ?? language.resolveLanguage(null), kind, requestAnyway)
      announceGoodreadsRequest(
        t,
        {
          settled: settledOnShelf(outcome),
          message: t(`${GOODREADS_MESSAGE_ROOT}.requested`, { title: item.title }),
          again: requestAnyway ? null : () => void request(item, kind, true),
          joinedRequestId: joinedRequestId(outcome),
        },
        router,
      )
      await afterRequest()
    } catch (reason) {
      if (!announceHeldRequest(t, router, reason, requestAnyway ? null : () => void request(item, kind, true))) {
        toast.error(errorMessage(reason, 'goodreads.requestFailed'))
      }
    } finally {
      requestingKey.value = null
    }
  }

  onMounted(() => void language.load())

  return { request, requestingKey, canRequest }
}
