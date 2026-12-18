import type { BulkRequestAction, BulkRequestBatch, BulkRequestHalfResult, BulkRequestItemState } from '@bookorbit/types'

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

/**
 * Why a book asked for complete is not followed to a read-along, once it is done: somebody else's
 * request for one format (never followed on their behalf), or anything else that left a format
 * neither on the shelf nor requested by this person.
 */
export function completionNoticeKey(
  action: BulkRequestAction,
  item: Pick<BulkRequestItemState, 'status' | 'completionId'> & { halves: readonly BulkRequestHalfResult[] },
): string | null {
  if (action !== 'complete' || item.status !== 'done' || item.completionId !== null) return null
  const foreign = item.halves.find((half) => half.reason === 'requested' && !half.requestVisible)
  if (foreign) return `sheet.notCompleted.foreignRequest.${foreign.mediaKind}`
  // Every format on the shelf or asked for by this person: it was following that could not start.
  const inHand = item.halves.every((half) => (half.reason === 'owned' && half.bookId !== null) || (half.requestId !== null && half.requestVisible))
  return inHand ? 'sheet.notCompleted.trackingFailed' : 'sheet.notCompleted.other'
}
