import { toast } from 'vue-sonner'
import type { Router } from 'vue-router'
import type { BookRequestOwnedHint } from '@bookorbit/types'
import { announcePossiblyOwned, possiblyOwnedError } from '@/features/book-requests/possiblyOwned'

type Translate = (key: string, params?: Record<string, unknown>) => string

/** A request the server answered as already on the shelf: it joined nothing and settled on a copy it is sure of. */
export function settledOnShelf(outcome: { request: { status: string }; subscribed: boolean } | null): boolean {
  return !!outcome && !outcome.subscribed && outcome.request.status === 'available'
}

/**
 * What a request from Goodreads says once it is filed, the way the request form says it. One the
 * server settled on a copy it is sure of says so, with "Request anyway" while `again` is given; one
 * that may only duplicate a copy names that copy beside the usual message.
 */
export function announceGoodreadsRequest(
  t: Translate,
  answer: { settled: boolean; hint: BookRequestOwnedHint | null; message: string; again: (() => void) | null },
): void {
  if (answer.settled && answer.again) {
    toast.success(t('bookRequests.search.alreadyInLibrary'), {
      action: { label: t('bookRequests.search.requestAnywayAction'), onClick: answer.again },
    })
    return
  }
  if (answer.hint) {
    toast.success(answer.message, {
      description: t('bookRequests.search.possiblyOwned', { title: answer.hint.title?.trim() || t('bookRequests.search.possiblyInLibrary') }),
    })
  } else toast.success(answer.message)
}

/**
 * A request the server held back because the shelf may already hold the book, said the way the
 * request form says it: the copy named, with Open and, while `again` is given, Request anyway.
 * False for any other failure, which the caller reports itself.
 */
export function announceHeldRequest(t: Translate, router: Pick<Router, 'push'> | undefined, reason: unknown, again: (() => void) | null): boolean {
  const refusal = possiblyOwnedError(reason)
  if (!refusal) return false
  announcePossiblyOwned(t, (bookId) => void router?.push({ name: 'book-detail', params: { bookId } }), refusal, again)
  return true
}
