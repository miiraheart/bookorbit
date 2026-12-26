import type { BookCompletionState, ReadAlongProgress, ReadAloudErrorCode } from '@bookorbit/types';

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
  /** The newest read-along job for the audiobook started since this "complete" was asked for, if any. */
  job: { id: string; status: string; errorCode: string | null } | null;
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
  | { kind: 'pair'; ebookBookId: number; audiobookBookId: number; note: string | null }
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
/** The job code the read-along worker leaves when it refused a job for that same reason. */
const REQUESTER_NOT_PERMITTED: ReadAloudErrorCode = 'requester_not_permitted';

function refusedForRequester(job: { status: string; errorCode: string | null }): boolean {
  return job.status === 'failed' && job.errorCode === REQUESTER_NOT_PERMITTED;
}

function landed(bookId: number | null, request: RequestSnapshot | null): number | null {
  if (bookId !== null) return bookId;
  return request?.status === 'available' ? request.matchedBookId : null;
}

/**
 * The next thing to do for one "complete": wait for the requests, wait for import pairing to link
 * the editions (it does the linking; this never links on its own), pair them, queue the
 * read-along, follow the job. Pure, so every transition is tested without a database.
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

  let note: string | null = null;
  if (!snapshot.linked && !snapshot.ebookRequest && !snapshot.audiobookRequest) {
    if (!snapshot.mayReadAlong && snapshot.pairedEbookBookId !== ebookBookId) {
      return { kind: 'settle', state: 'attention', reason: NO_PERMISSION_READ_ALONG, jobId: null };
    }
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
    return { kind: 'pair', ebookBookId, audiobookBookId, note };
  }
  return followBuild(snapshot, ebookBookId, audiobookBookId, note);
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
    case 'failed':
      // The worker refuses a queued job whose requester lost the right: that is a pause, not the end,
      // and the read-along is queued again once the right comes back. Any other failure ends it.
      if (refusedForRequester(job)) {
        if (!snapshot.mayReadAlong) return { kind: 'settle', state: 'attention', reason: NO_PERMISSION_READ_ALONG, jobId: job.id };
        return { kind: 'build', ebookBookId, audiobookBookId, note };
      }
      return { kind: 'settle', state: 'failed', reason: 'READ_ALONG_FAILED', jobId: job.id };
    default:
      return { kind: 'settle', state: 'failed', reason: `READ_ALONG_${job.status.toUpperCase()}`, jobId: job.id };
  }
}

/** The read-along column of the progress line. */
export function readAlongProgress(state: BookCompletionState, job: { status: string; errorCode: string | null } | null): ReadAlongProgress {
  // A job the worker refused because the requester lost the right is a pause: a new one is built later.
  if (job === null || refusedForRequester(job)) return state === 'ready' ? 'ready' : 'none';
  const jobStatus = job.status;
  if (jobStatus === 'queued') return 'queued';
  if (jobStatus === 'processing') return 'building';
  if (jobStatus === 'awaiting_review') return 'review';
  if (jobStatus === 'completed' || jobStatus === 'completed_with_warnings') return 'ready';
  return 'failed';
}
