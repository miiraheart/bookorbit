import {
  BOOK_REQUEST_MEDIA_KINDS,
  isCancellableBookRequestStatus,
  type BookRequestMediaKind,
  type GoodreadsShelfRow,
  type GoodreadsRequestState,
} from '@bookorbit/types'
import { possiblyOwnedError, type PossiblyOwnedRefusal } from '@/features/book-requests/possiblyOwned'
import type { GoodreadsRequestOutcome } from '../api/goodreads.api'
import { settledOnShelf } from './requestToast'

/** A request that no longer holds the work: requesting again is allowed. */
export const RELEASED_STATUSES: ReadonlySet<string> = new Set(['cancelled', 'rejected'])

export function isLiveRequest(state: GoodreadsRequestState | null | undefined): boolean {
  return !!state && !RELEASED_STATUSES.has(state.status)
}

/** A row the server held back because a copy on the shelf may already be the book, with that copy. */
export interface HeldRequest {
  row: GoodreadsShelfRow
  kind: BookRequestMediaKind
  refusal: PossiblyOwnedRefusal
}

export interface BulkRequestSummary {
  requested: number
  owned: number
  alreadyRequested: number
  failed: number
  /** Not requested, in the order asked, each to be opened or requested anyway by hand. */
  held: HeldRequest[]
}

export interface BulkCancelSummary {
  cancelled: number
  owned: number
  notCancellable: number
  failed: number
}

/** Owned books are never requested, and a book whose request is still alive is not requested twice. */
export function requestableRows(rows: GoodreadsShelfRow[], kind: BookRequestMediaKind): GoodreadsShelfRow[] {
  return rows.filter((row) => row.bookIds.length === 0 && !isLiveRequest(row.requests[kind]))
}

/** Only requests BookOrbit itself still lets you cancel, and never one for a book already owned. */
function rowCancellableIds(row: GoodreadsShelfRow): number[] {
  if (row.bookIds.length > 0) return []
  return BOOK_REQUEST_MEDIA_KINDS.flatMap((kind) => {
    const state = row.requests[kind]
    return state && isCancellableBookRequestStatus(state.status) ? [state.id] : []
  })
}

export function cancellableRequestIds(rows: GoodreadsShelfRow[]): number[] {
  return [...new Set(rows.flatMap(rowCancellableIds))]
}

/**
 * One at a time, through the same call as the single Request button, so each book gets the same
 * checks. A book the server settled on a copy it is sure of counts as owned, not requested, and one
 * it held back beside a copy that may be the book is listed in `held`, never requested.
 */
export async function requestRows(
  rows: GoodreadsShelfRow[],
  kind: BookRequestMediaKind,
  request: (row: GoodreadsShelfRow) => Promise<GoodreadsRequestOutcome | null>,
  onDone: (row: GoodreadsShelfRow, outcome: GoodreadsRequestOutcome | null) => void,
): Promise<BulkRequestSummary> {
  const wanted = requestableRows(rows, kind)
  const owned = rows.filter((row) => row.bookIds.length > 0).length
  const summary: BulkRequestSummary = { requested: 0, owned, alreadyRequested: rows.length - owned - wanted.length, failed: 0, held: [] }
  for (const row of wanted) {
    try {
      const outcome = await request(row)
      onDone(row, outcome)
      if (settledOnShelf(outcome)) summary.owned += 1
      else summary.requested += 1
    } catch (reason) {
      const refusal = possiblyOwnedError(reason)
      if (refusal) summary.held.push({ row, kind, refusal })
      else summary.failed += 1
    }
  }
  return summary
}

export function cancelSummary(rows: GoodreadsShelfRow[], cancelled: number, failed: number): BulkCancelSummary {
  const owned = rows.filter((row) => row.bookIds.length > 0).length
  return { cancelled, owned, notCancellable: rows.length - owned - rows.filter((row) => rowCancellableIds(row).length > 0).length, failed }
}
