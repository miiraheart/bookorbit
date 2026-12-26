import { onUnmounted, ref, shallowRef } from 'vue'
import { toast } from 'vue-sonner'
import {
  GET_COMPLETE_NEEDS_READ_ALONG_ERROR_CODE,
  MAX_BULK_REQUEST_ITEMS,
  type BulkRequestAction,
  type BulkRequestBatch,
  type BulkRequestItemPayload,
  type BulkRequestPreview,
} from '@bookorbit/types'
import { ApiError, errorMessage } from '@/lib/api-json'
import { i18n } from '@/i18n'
import { createBulkRequest, fetchBulkRequest, previewBulkRequest } from '../api/bulkRequest.api'
import { BULK_REQUEST_MESSAGE_ROOT, installBulkRequestMessages } from '../i18n'
import { batchDone } from '../lib/result'

installBulkRequestMessages()

const POLL_MS = 3000

/** A bulk request waiting for the person to confirm it, with what it would do. */
export interface BulkRequestConfirmation {
  action: BulkRequestAction
  items: BulkRequestItemPayload[]
  preview: BulkRequestPreview
}

/**
 * Sends a bulk request and follows it: what it would do is shown first and nothing goes out until
 * the person confirms; then the server works the books one at a time, and the sheet reads the batch
 * again every few seconds until every book is done.
 */
export function useBulkRequestRun() {
  const batch = shallowRef<BulkRequestBatch | null>(null)
  const open = ref(false)
  const sending = ref(false)
  const confirming = shallowRef<BulkRequestConfirmation | null>(null)
  let answer: ((yes: boolean) => void) | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let run = 0
  let disposed = false

  function stopPolling(): void {
    if (timer !== null) clearTimeout(timer)
    timer = null
    run += 1
  }

  function schedulePoll(): void {
    const owner = run
    timer = setTimeout(() => void poll(owner), POLL_MS)
  }

  async function poll(owner: number): Promise<void> {
    const current = batch.value
    if (!current || batchDone(current)) return
    let next = current
    try {
      next = await fetchBulkRequest(current.id)
    } catch {
      // A missed read is caught up by the next one.
    }
    if (disposed || owner !== run) return
    batch.value = next
    if (!batchDone(next)) schedulePoll()
  }

  async function send(action: BulkRequestAction, items: BulkRequestItemPayload[]): Promise<boolean> {
    if (sending.value || items.length === 0) return false
    if (items.length > MAX_BULK_REQUEST_ITEMS) {
      toast.error(i18n.global.t(`${BULK_REQUEST_MESSAGE_ROOT}.tooMany`, { max: MAX_BULK_REQUEST_ITEMS }))
      return false
    }
    sending.value = true
    let preview: BulkRequestPreview
    try {
      preview = await previewBulkRequest(action, items)
    } catch (reason) {
      toast.error(failureText(reason))
      sending.value = false
      return false
    }
    if (disposed || !(await ask({ action, items, preview }))) {
      sending.value = false
      return false
    }
    stopPolling()
    try {
      const created = await createBulkRequest(action, items)
      if (disposed) return false
      batch.value = created
      open.value = true
      schedulePoll()
      return true
    } catch (reason) {
      toast.error(failureText(reason))
      return false
    } finally {
      sending.value = false
    }
  }

  function ask(confirmation: BulkRequestConfirmation): Promise<boolean> {
    return new Promise((resolve) => {
      answer = (yes) => {
        answer = null
        confirming.value = null
        resolve(yes)
      }
      confirming.value = confirmation
    })
  }

  function confirm(): void {
    answer?.(true)
  }

  function cancel(): void {
    answer?.(false)
  }

  function failureText(reason: unknown): string {
    if (reason instanceof ApiError && reason.errorCode === GET_COMPLETE_NEEDS_READ_ALONG_ERROR_CODE) {
      return i18n.global.t(`${BULK_REQUEST_MESSAGE_ROOT}.getComplete.needsReadAlong`)
    }
    return errorMessage(reason, `${BULK_REQUEST_MESSAGE_ROOT}.failed`)
  }

  function close(): void {
    open.value = false
  }

  onUnmounted(() => {
    disposed = true
    stopPolling()
    answer?.(false)
  })

  return { batch, open, sending, confirming, send, confirm, cancel, close }
}
