import type { BulkRequestBatch, BulkRequestHalfResult } from '@bookorbit/types'

export function batchDone(batch: BulkRequestBatch | null): boolean {
  return !!batch && batch.items.every((item) => item.status === 'done')
}

export function doneCount(batch: BulkRequestBatch | null): number {
  return batch?.items.filter((item) => item.status === 'done').length ?? 0
}

/** What a half says on the sheet: the outcome, or for a skip, why. */
export function halfLabelKey(half: BulkRequestHalfResult): string {
  if (half.outcome === 'skipped' && half.reason) return `reason.${half.reason}`
  return `outcome.${half.outcome}`
}

/** Where a half's link goes: the request when the viewer may open it, else the copy on the shelf. */
export function halfLink(half: BulkRequestHalfResult): { kind: 'request'; id: number } | { kind: 'book'; id: number } | null {
  if (half.requestId !== null && half.requestVisible) return { kind: 'request', id: half.requestId }
  if (half.bookId !== null) return { kind: 'book', id: half.bookId }
  return null
}
