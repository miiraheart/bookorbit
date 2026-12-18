import type { BookCompletion, BulkRequestAction, BulkRequestBatch, BulkRequestItemPayload, BulkRequestPreview } from '@bookorbit/types'
import { apiJson, jsonBody } from '@/lib/api-json'

export function createBulkRequest(action: BulkRequestAction, items: BulkRequestItemPayload[]): Promise<BulkRequestBatch> {
  return apiJson<BulkRequestBatch>('/api/v1/book-request-batches', jsonBody('POST', { action, items }), 'bulkRequest.failed')
}

/** What sending these books would do, with nothing sent. */
export function previewBulkRequest(action: BulkRequestAction, items: BulkRequestItemPayload[]): Promise<BulkRequestPreview> {
  return apiJson<BulkRequestPreview>('/api/v1/book-request-batches/preview', jsonBody('POST', { action, items }), 'bulkRequest.failed')
}

export function fetchBulkRequest(id: number): Promise<BulkRequestBatch> {
  return apiJson<BulkRequestBatch>(`/api/v1/book-request-batches/${id}`, undefined, 'bulkRequest.failed')
}

export function fetchBookCompletions(): Promise<BookCompletion[]> {
  return apiJson<BookCompletion[]>('/api/v1/book-completions', undefined, 'bulkRequest.completionsFailed')
}
