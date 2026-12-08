import { toast } from 'vue-sonner'
import { isBookRequestMediaKind, type BookRequestFailureMeta, type BookRequestMediaKind } from '@bookorbit/types'
import { ApiError } from '@/lib/api-json'

type Translate = (key: string, params?: Record<string, unknown>) => string

/** A submission the server held back beside a copy that may already be this work in this format. */
export interface PossiblyOwnedRefusal {
  mediaKind: BookRequestMediaKind
  /** Null when the requester may not see that copy. */
  bookId: number | null
  title: string | null
}

/** Reads `SUBMIT_POSSIBLY_OWNED` out of a refused submission's code and details, or null for any other answer. */
export function possiblyOwnedRefusal(failure: { code: string | null; meta: BookRequestFailureMeta | null } | null): PossiblyOwnedRefusal | null {
  const meta = failure?.meta ?? {}
  const mediaKind = meta.mediaKind
  if (failure?.code !== 'SUBMIT_POSSIBLY_OWNED' || typeof mediaKind !== 'string' || !isBookRequestMediaKind(mediaKind)) return null
  return { mediaKind, bookId: typeof meta.bookId === 'number' ? meta.bookId : null, title: typeof meta.title === 'string' ? meta.title : null }
}

/** The same, for a call that throws the refusal as an `ApiError`. */
export function possiblyOwnedError(reason: unknown): PossiblyOwnedRefusal | null {
  return reason instanceof ApiError ? possiblyOwnedRefusal({ code: reason.errorCode, meta: reason.errorMeta }) : null
}

/**
 * Says nothing was requested because the shelf may already hold it, naming the copy and its format,
 * with Open on that copy when the requester may see it and Request anyway while `again` is given.
 */
export function announcePossiblyOwned(
  t: Translate,
  open: (bookId: number) => void,
  refusal: PossiblyOwnedRefusal,
  again: (() => void) | null,
): void {
  const title = refusal.title?.trim()
  const { bookId } = refusal
  toast.warning(t('bookRequests.search.possiblyOwnedHeld'), {
    description: title
      ? t('bookRequests.search.possiblyOwnedCopy', { title, kind: t(`bookRequests.mediaKind.${refusal.mediaKind}`) })
      : t('bookRequests.search.possiblyInLibrary'),
    duration: 15_000,
    ...(again ? { action: { label: t('bookRequests.search.requestAnywayAction'), onClick: again } } : {}),
    ...(bookId !== null ? { cancel: { label: t('bookRequests.missingFormat.open'), onClick: () => open(bookId) } } : {}),
  })
}
