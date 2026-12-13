import { onUnmounted, ref, shallowRef } from 'vue'
import { toast } from 'vue-sonner'
import {
  GET_COMPLETE_NEEDS_READ_ALONG_ERROR_CODE,
  MAX_BULK_REQUEST_ITEMS,
  type BulkRequestAction,
  type BulkRequestBatch,
  type BulkRequestItemPayload,
} from '@bookorbit/types'
import { ApiError, errorMessage } from '@/lib/api-json'
import { i18n } from '@/i18n'
import { createBulkRequest, fetchBulkRequest } from '../api/bulkRequest.api'
import { BULK_REQUEST_MESSAGE_ROOT, installBulkRequestMessages } from '../i18n'
import { batchDone } from '../lib/result'

installBulkRequestMessages()

const POLL_MS = 3000

/**
 * Sends a bulk request and follows it: the server works the books one at a time, and the sheet
 * reads the batch again every few seconds until every book is done.
 */
export function useBulkRequestRun() {
  const batch = shallowRef<BulkRequestBatch | null>(null)
  const open = ref(false)
  const sending = ref(false)
  let timer: ReturnType<typeof setTimeout> | null = null

  function stopPolling(): void {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  async function poll(): Promise<void> {
    const current = batch.value
    if (!current || batchDone(current)) return
    try {
      batch.value = await fetchBulkRequest(current.id)
    } catch {
      // A missed read is caught up by the next one.
    }
    if (!batchDone(batch.value)) timer = setTimeout(() => void poll(), POLL_MS)
  }

  async function send(action: BulkRequestAction, items: BulkRequestItemPayload[]): Promise<boolean> {
    if (sending.value || items.length === 0) return false
    if (items.length > MAX_BULK_REQUEST_ITEMS) {
      toast.error(i18n.global.t(`${BULK_REQUEST_MESSAGE_ROOT}.tooMany`, { max: MAX_BULK_REQUEST_ITEMS }))
      return false
    }
    sending.value = true
    stopPolling()
    try {
      batch.value = await createBulkRequest(action, items)
      open.value = true
      timer = setTimeout(() => void poll(), POLL_MS)
      return true
    } catch (reason) {
      const needsReadAlong = reason instanceof ApiError && reason.errorCode === GET_COMPLETE_NEEDS_READ_ALONG_ERROR_CODE
      toast.error(
        needsReadAlong
          ? i18n.global.t(`${BULK_REQUEST_MESSAGE_ROOT}.getComplete.needsReadAlong`)
          : errorMessage(reason, `${BULK_REQUEST_MESSAGE_ROOT}.failed`),
      )
      return false
    } finally {
      sending.value = false
    }
  }

  function close(): void {
    open.value = false
  }

  onUnmounted(stopPolling)

  return { batch, open, sending, send, close }
}
