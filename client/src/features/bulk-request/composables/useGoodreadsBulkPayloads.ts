import { onMounted } from 'vue'
import type { BulkRequestItemPayload, GoodreadsShelfItem } from '@bookorbit/types'
import { useRequestLanguageDefault } from '@/features/book-requests/composables/useRequestDestinationDefault'
import { goodreadsItemPayload } from '../lib/payload'

/**
 * Payloads for Goodreads-shaped rows, in the language their own Request button uses: the row's own
 * when a feed claimed one, else the requester's default.
 */
export function useGoodreadsBulkPayloads() {
  const language = useRequestLanguageDefault()
  onMounted(() => void language.load())

  function payloadFor(item: GoodreadsShelfItem & { language?: string | null }): BulkRequestItemPayload {
    return goodreadsItemPayload(item, item.language ?? language.resolveLanguage(null))
  }

  return { payloadFor }
}
