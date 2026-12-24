import { HttpException } from '@nestjs/common';
import type {
  BookRequestAvailability,
  BookRequestAvailabilityQuery,
  BookRequestMediaKind,
  BookRequestSubmitResult,
  BulkRequestAction,
  BulkRequestHalfResult,
  BulkRequestItemPayload,
  BulkSkipReason,
} from '@bookorbit/types';

/** The media an action asks for. "Complete" asks for both, and keeps whichever is already there. */
export function kindsFor(action: BulkRequestAction): BookRequestMediaKind[] {
  if (action === 'ebook' || action === 'audiobook') return [action];
  return ['ebook', 'audiobook'];
}

export function availabilityQuery(payload: BulkRequestItemPayload, mediaKind: BookRequestMediaKind): BookRequestAvailabilityQuery {
  return {
    title: payload.title,
    mediaKind,
    ...(payload.authors?.[0] ? { author: payload.authors[0] } : {}),
    ...(payload.isbn13 ? { isbn13: payload.isbn13 } : {}),
    ...(payload.providerKey && payload.providerId ? { providerKey: payload.providerKey, providerId: payload.providerId } : {}),
    ...(payload.targetBookId ? { bookId: payload.targetBookId } : {}),
    ...(payload.language ? { language: payload.language } : {}),
  };
}

export function half(mediaKind: BookRequestMediaKind, fields: Partial<BulkRequestHalfResult>): BulkRequestHalfResult {
  return { mediaKind, outcome: 'skipped', reason: null, requestId: null, requestVisible: false, bookId: null, message: null, ...fields };
}

/**
 * Why a half is not asked for, read before anything is submitted: submitting first would file an
 * `available` row for a copy already owned, or join a request somebody else made.
 */
export function skipFromAvailability(
  mediaKind: BookRequestMediaKind,
  availability: BookRequestAvailability | undefined,
): BulkRequestHalfResult | null {
  if (!availability) return null;
  if (availability.ownedBookId) return half(mediaKind, { reason: 'owned', bookId: availability.ownedBookId });
  if (availability.existingRequestId) {
    const visible = availability.alreadySubscribed;
    return half(mediaKind, { reason: 'requested', requestId: visible ? availability.existingRequestId : null, requestVisible: visible });
  }
  if (availability.possiblyOwnedBookId) return half(mediaKind, { reason: 'possiblyOwned', bookId: availability.possiblyOwnedBookId });
  return null;
}

/** A half as its owner may see it: another person's request is never named, also in rows stored before that rule. */
export function presentHalf(result: BulkRequestHalfResult): BulkRequestHalfResult {
  return result.requestVisible ? result : { ...result, requestId: null };
}

/**
 * What a submission answered. The owner getting their own request back (a restart re-sending an
 * item it had already sent) is that request; a request somebody else made is a skip.
 */
export function halfFromSubmit(mediaKind: BookRequestMediaKind, result: BookRequestSubmitResult, userId: number): BulkRequestHalfResult {
  const requestId = result.request.id;
  if (result.subscribed && result.request.userId !== userId) {
    return half(mediaKind, { reason: 'requested', requestId, requestVisible: true });
  }
  return half(mediaKind, { outcome: 'requested', requestId, requestVisible: true });
}

/** A refusal, read by its code: a library copy is a skip, the self-serve limit stops the batch. */
export function halfFromError(mediaKind: BookRequestMediaKind, error: unknown): { half: BulkRequestHalfResult; stop: boolean } {
  const body = error instanceof HttpException ? error.getResponse() : null;
  const code = body && typeof body === 'object' ? (body as { errorCode?: unknown }).errorCode : undefined;
  const meta = body && typeof body === 'object' ? ((body as { errorMeta?: Record<string, unknown> }).errorMeta ?? {}) : {};
  const bookId = typeof meta.bookId === 'number' ? meta.bookId : null;
  if (code === 'SUBMIT_POSSIBLY_OWNED') return { half: half(mediaKind, { reason: 'possiblyOwned', bookId }), stop: false };
  if (code === 'SUBMIT_TARGET_BOOK_HAS_MEDIUM') return { half: half(mediaKind, { reason: 'owned', bookId }), stop: false };
  if (code === 'SUBMIT_SELF_SERVE_LIMIT') return { half: half(mediaKind, { reason: 'selfServeLimit' }), stop: true };
  const message = error instanceof Error ? error.message : String(error);
  return { half: half(mediaKind, { outcome: 'failed', message: message.slice(0, 300) }), stop: false };
}

/** Every half of an item closed with one reason, for the items left when a batch stops. */
export function stoppedHalves(action: BulkRequestAction, reason: BulkSkipReason): BulkRequestHalfResult[] {
  return kindsFor(action).map((mediaKind) => half(mediaKind, { reason }));
}

/** A request in one of these will never bring its book: an item does not follow it any more. */
export const ENDED_REQUEST_STATUSES: ReadonlySet<string> = new Set(['failed', 'cancelled', 'rejected']);

/**
 * This item's own earlier request stays the record when a later try failed, found that same
 * request, or found the format on the shelf (which that very request may have brought). The later
 * try wins when the earlier request is gone: it is in `ended`, the later try names another request,
 * or it finds somebody else's request on the key, which only happens once the item's own has left it.
 */
export function keepEarlier(
  earlier: readonly BulkRequestHalfResult[],
  later: BulkRequestHalfResult[],
  ended: ReadonlySet<number> = new Set(),
): BulkRequestHalfResult[] {
  return later.map((laterHalf) => {
    const before = earlier.find((half) => half.mediaKind === laterHalf.mediaKind);
    if (before?.outcome !== 'requested' || before.requestId === null || ended.has(before.requestId)) return laterHalf;
    const otherRequest = laterHalf.requestId !== null && laterHalf.requestId !== before.requestId;
    const someoneElses = laterHalf.reason === 'requested' && !laterHalf.requestVisible;
    return otherRequest || someoneElses ? laterHalf : before;
  });
}
