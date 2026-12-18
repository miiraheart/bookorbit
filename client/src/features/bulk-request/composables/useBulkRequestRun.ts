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
import { useBookRequestProgress } from '@/features/book-requests/composables/useBookRequestProgress'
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
  /** Every read of the batch, poll or request change: only the newest one started may write. */
  let reads = 0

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
    const read = ++reads
    try {
      next = await fetchBulkRequest(current.id)
    } catch {
      // A missed read is caught up by the next one.
    }
    if (disposed || owner !== run) return
    // A read started later by a request change has already said something newer.
    if (read === reads) batch.value = next
    if (!batchDone(batch.value)) schedulePoll()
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

  // A request moving on (searching, downloading, filed) is read again while the sheet shows it,
  // after the run too: the run only saw each request when it was made.
  useBookRequestProgress().onRequestsChanged(() => {
    const current = batch.value
    if (!open.value || !current || disposed) return
    const read = ++reads
    void fetchBulkRequest(current.id)
      .then((next) => {
        // Only the newest read counts: an older answer arriving last would put a finished book back to running.
        if (!disposed && read === reads && batch.value?.id === next.id) batch.value = next
      })
      .catch(() => undefined)
  })

  onUnmounted(() => {
    disposed = true
    stopPolling()
    answer?.(false)
  })

  return { batch, open, sending, confirming, send, confirm, cancel, close }
}
