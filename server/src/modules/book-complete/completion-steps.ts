import type { BookCompletionState, ReadAlongProgress } from '@bookorbit/types';

import { ENDED_REQUEST_STATUSES } from './bulk-plan';

/** What a request says, for one half of a "complete". */
export interface RequestSnapshot {
  status: string;
  matchedBookId: number | null;
  failureCode: string | null;
}

/** Everything one step needs, read fresh each time so a restart loses nothing. */
export interface CompletionSnapshot {
  ebookBookId: number | null;
  audiobookBookId: number | null;
  ebookRequest: RequestSnapshot | null;
  audiobookRequest: RequestSnapshot | null;
  linked: boolean;
  /** The ebook the audiobook is paired with for read-along, if any. */
  pairedEbookBookId: number | null;
  /** That pair is with this ebook, but the EPUB it names cannot be found again: it is written anew before a build. */
  pairFileLost: boolean;
  /** When that pair was made, if known. */
  pairedAt: Date | null;
  /** When this "complete" was asked for. */
  askedAt: Date;
  /** It stopped last time because the pair was changed after the ask: only this ebook paired again carries it on. */
  stoppedOnPairChange: boolean;
  /** A pair is stored for the audiobook, but its ebook is no longer on the shelf. */
  storedPairGone: boolean;
  /** The newest read-along job for the audiobook started since this "complete" was asked for, if any. */
  job: { id: string; status: string } | null;
  /** A read-along the audiobook already has, made from the ebook's EPUB. */
  readAlongMade: boolean;
  /** When both books were first seen on the shelf. */
  bothLandedAt: Date | null;
  /**
   * Why the link this service would make is left out, read afresh every pass for two shelf books
   * not yet linked: the requester may not link books, or cannot edit one of them or their group.
   * Null when it may link, or when no link is to be made by this service.
   */
  linkSkip: LinkSkip | null;
  /** The requester may pair books and build read-alongs by hand. */
  mayReadAlong: boolean;
  now: Date;
}

export type CompletionStep =
  | { kind: 'wait'; state: BookCompletionState; ebookBookId: number | null; audiobookBookId: number | null }
  | { kind: 'link'; ebookBookId: number; audiobookBookId: number }
  | { kind: 'pair'; ebookBookId: number; audiobookBookId: number; replacesEbookBookId: number | null; note: string | null }
  | { kind: 'build'; ebookBookId: number; audiobookBookId: number; note: string | null }
  | { kind: 'settle'; state: BookCompletionState; reason: string | null; jobId: string | null };

/** How long both editions may sit unlinked, with nothing said why, before a person is asked. */
export const LINK_GRACE_MS = 15 * 60_000;

export type LinkSkip = 'LINK_SKIPPED_NO_PERMISSION' | 'LINK_SKIPPED_NO_ACCESS';

/** Linking was left out because the requester may not link books; pairing went on without it. */
export const LINK_SKIPPED_NO_PERMISSION: LinkSkip = 'LINK_SKIPPED_NO_PERMISSION';
/** Linking was refused because the requester cannot edit one of the books or their group; pairing went on without it. */
export const LINK_SKIPPED_NO_ACCESS: LinkSkip = 'LINK_SKIPPED_NO_ACCESS';
/** The requester lost the right to pair books or build read-alongs after asking: nothing more is done until it comes back. */
export const NO_PERMISSION_READ_ALONG = 'NO_PERMISSION_READ_ALONG';
/**
 * The audiobook was paired with another ebook after this "complete" was asked for, by a person or
 * another "complete" (an earlier ask whose books landed first counts too): that newer pair is kept, and this one stops until the pair is changed back.
 * A row stopped this way after its month of being followed is not looked at again.
 */
export const PAIR_CHANGED = 'PAIR_CHANGED';

function landed(bookId: number | null, request: RequestSnapshot | null): number | null {
  if (bookId !== null) return bookId;
  return request?.status === 'available' ? request.matchedBookId : null;
}

/**
 * The next thing to do for one "complete": wait for the requests, wait for import pairing to link
 * editions that arrived through a request (this links only two books that were both on the shelf
 * before anything was asked, when the requester may), pair them, queue the read-along, follow
 * the job. A pair the audiobook already had with another ebook when this was asked for is
 * replaced; one made after is newer and kept. Pure, so every transition is tested without a
 * database.
 */
export function nextCompletionStep(snapshot: CompletionSnapshot): CompletionStep {
  for (const request of [snapshot.ebookRequest, snapshot.audiobookRequest]) {
    if (request && ENDED_REQUEST_STATUSES.has(request.status)) {
      return { kind: 'settle', state: 'failed', reason: `REQUEST_${request.status.toUpperCase()}`, jobId: null };
    }
  }

  const ebookBookId = landed(snapshot.ebookBookId, snapshot.ebookRequest);
  const audiobookBookId = landed(snapshot.audiobookBookId, snapshot.audiobookRequest);
  if (ebookBookId === null || audiobookBookId === null) return { kind: 'wait', state: 'waiting', ebookBookId, audiobookBookId };

  // The missing format landed beside the other one in the same book: nothing to link or pair.
  if (ebookBookId === audiobookBookId) return followBuild(snapshot, ebookBookId, audiobookBookId, null);

  // Checked before anything is linked, so books are not linked for an audiobook already paired anew.
  // Once stopped, a pair removed since is a choice too: only this ebook paired again carries it on.
  // A newer pair whose ebook has left the shelf is no choice to keep, so the stop lifts.
  if (snapshot.stoppedOnPairChange && snapshot.pairedEbookBookId !== ebookBookId && !snapshot.storedPairGone) {
    return { kind: 'settle', state: 'attention', reason: PAIR_CHANGED, jobId: null };
  }
  const replacesEbookBookId = snapshot.pairedEbookBookId !== null && snapshot.pairedEbookBookId !== ebookBookId ? snapshot.pairedEbookBookId : null;
  if (replacesEbookBookId !== null && pairedSinceAsked(snapshot)) {
    return { kind: 'settle', state: 'attention', reason: PAIR_CHANGED, jobId: null };
  }

  const shelfOnly = !snapshot.ebookRequest && !snapshot.audiobookRequest;
  // Already paired with each other: linking was only ever a step towards that, so editions an editor
  // has since unlinked are never linked again, nor waited on.
  if (!snapshot.linked && snapshot.pairedEbookBookId === ebookBookId) {
    return followBuild(snapshot, ebookBookId, audiobookBookId, shelfOnly ? snapshot.linkSkip : null);
  }

  let note: string | null = null;
  if (!snapshot.linked && shelfOnly) {
    if (!snapshot.mayReadAlong) return { kind: 'settle', state: 'attention', reason: NO_PERMISSION_READ_ALONG, jobId: null };
    // Both were on the shelf before anything was asked, so no import will link them: this does,
    // when the requester may. Pairing never needs a link, so without that right it goes on unlinked.
    if (snapshot.linkSkip === null) return { kind: 'link', ebookBookId, audiobookBookId };
    note = snapshot.linkSkip;
  } else if (!snapshot.linked) {
    const refusal = [snapshot.ebookRequest?.failureCode, snapshot.audiobookRequest?.failureCode].find((code) => code?.startsWith('NOT_LINKED'));
    if (refusal) return { kind: 'settle', state: 'attention', reason: refusal, jobId: null };
    const since = snapshot.bothLandedAt ?? snapshot.now;
    if (snapshot.now.getTime() - since.getTime() >= LINK_GRACE_MS) return { kind: 'settle', state: 'attention', reason: 'NOT_LINKED', jobId: null };
    return { kind: 'wait', state: 'linking', ebookBookId, audiobookBookId };
  }

  if (snapshot.pairedEbookBookId !== ebookBookId) {
    if (!snapshot.mayReadAlong) return { kind: 'settle', state: 'attention', reason: NO_PERMISSION_READ_ALONG, jobId: null };
    return { kind: 'pair', ebookBookId, audiobookBookId, replacesEbookBookId, note };
  }
  return followBuild(snapshot, ebookBookId, audiobookBookId, note);
}

/** A pair whose date cannot be read is taken as older than the ask, so it is replaced as before. */
function pairedSinceAsked(snapshot: CompletionSnapshot): boolean {
  return snapshot.pairedAt !== null && snapshot.pairedAt.getTime() >= snapshot.askedAt.getTime();
}

/**
 * Queue the read-along unless one is under way or already made, then follow its job. A job
 * someone else started is followed whatever the requester may do.
 */
function followBuild(snapshot: CompletionSnapshot, ebookBookId: number, audiobookBookId: number, note: string | null): CompletionStep {
  const job = snapshot.job;
  if (!job) {
    if (snapshot.readAlongMade) return { kind: 'settle', state: 'ready', reason: note, jobId: null };
    if (!snapshot.mayReadAlong) return { kind: 'settle', state: 'attention', reason: NO_PERMISSION_READ_ALONG, jobId: null };
    if (snapshot.pairFileLost) return { kind: 'pair', ebookBookId, audiobookBookId, replacesEbookBookId: null, note };
    return { kind: 'build', ebookBookId, audiobookBookId, note };
  }
  switch (job.status) {
    case 'completed':
    case 'completed_with_warnings':
      return { kind: 'settle', state: 'ready', reason: note, jobId: job.id };
    case 'awaiting_review':
      return { kind: 'settle', state: 'review', reason: note, jobId: job.id };
    case 'queued':
    case 'processing':
      return { kind: 'settle', state: 'building', reason: note, jobId: job.id };
    default:
      return { kind: 'settle', state: 'failed', reason: `READ_ALONG_${job.status.toUpperCase()}`, jobId: job.id };
  }
}

/** The read-along column of the progress line. */
export function readAlongProgress(state: BookCompletionState, jobStatus: string | null): ReadAlongProgress {
  if (jobStatus === null) return state === 'ready' ? 'ready' : 'none';
  if (jobStatus === 'queued') return 'queued';
  if (jobStatus === 'processing') return 'building';
  if (jobStatus === 'awaiting_review') return 'review';
  if (jobStatus === 'completed' || jobStatus === 'completed_with_warnings') return 'ready';
  return 'failed';
}
