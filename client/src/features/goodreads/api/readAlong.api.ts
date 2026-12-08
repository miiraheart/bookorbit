import {
  BOOK_REQUEST_MEDIA_KINDS,
  type BookRequestMediaKind,
  type BookRequestOwnedHint,
  type BookRequestPairSubmitResult,
  type BookRequestStatus,
  type BookRequestSubmitResult,
  type GoodreadsShelfItem,
} from '@bookorbit/types'
import { apiJson, jsonBody } from '@/lib/api-json'
import type { ReadAlongStart } from '../lib/readAlongPlan'
import { goodreadsWork } from './goodreads.api'

/** One half as the server answered it. `created` is false for a request she already had or joined. */
export interface ReadAlongRequest {
  mediaKind: BookRequestMediaKind
  id: number
  status: BookRequestStatus
  selfServe: boolean
  created: boolean
  /** A copy on the shelf that may be this half. Always null now: the server refuses such a half instead. */
  possiblyOwned: BookRequestOwnedHint | null
}

function toRequest(mediaKind: BookRequestMediaKind, result: BookRequestSubmitResult): ReadAlongRequest {
  return {
    mediaKind,
    id: result.request.id,
    status: result.request.status,
    selfServe: result.request.selfServe === true,
    created: !result.subscribed,
    possiblyOwned: result.possiblyOwned ?? null,
  }
}

/**
 * Self-serve, so automation stays out of it and nothing is sent until she picks. A pair goes
 * through the pair route, which joins what exists; a lone half beside an owned copy joins that book.
 * `anyway` names the halves asked for even though a copy on the shelf is, or may be, that half;
 * every other half keeps the check.
 */
export async function startGoodreadsReadAlong(
  item: GoodreadsShelfItem,
  language: string | null,
  start: ReadAlongStart,
  anyway: readonly BookRequestMediaKind[] = [],
): Promise<ReadAlongRequest[]> {
  const work = { ...goodreadsWork(item, language), selfServe: true }
  const past = (kind: BookRequestMediaKind) => (anyway.includes(kind) ? { requestAnyway: true } : {})
  if (start.kind === 'single') {
    const result = await apiJson<BookRequestSubmitResult>(
      '/api/v1/book-requests',
      jsonBody('POST', { ...work, ...past(start.mediaKind), mediaKind: start.mediaKind, ...(start.joinBookId ? { targetBookId: start.joinBookId } : {}) }),
      'goodreads.requestFailed',
    )
    return [toRequest(start.mediaKind, result)]
  }
  const result = await apiJson<BookRequestPairSubmitResult>(
    '/api/v1/book-requests/pairs',
    jsonBody('POST', { ...work, ebook: past('ebook'), audiobook: past('audiobook') }),
    'goodreads.requestFailed',
  )
  return BOOK_REQUEST_MEDIA_KINDS.map((kind) => toRequest(kind, result[kind]))
}
