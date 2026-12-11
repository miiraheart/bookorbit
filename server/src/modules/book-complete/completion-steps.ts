import type { BookCompletionState, ReadAlongProgress } from '@bookorbit/types';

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
  job: { id: string; status: string } | null;
  /** A read-along the audiobook already has, made from the ebook's EPUB. */
  readAlongMade: boolean;
  /** When both books were first seen on the shelf. */
  bothLandedAt: Date | null;
  now: Date;
}

export type CompletionStep =
  | { kind: 'wait'; state: BookCompletionState; ebookBookId: number | null; audiobookBookId: number | null }
  | { kind: 'link'; ebookBookId: number; audiobookBookId: number }
  | { kind: 'pair'; ebookBookId: number; audiobookBookId: number }
  | { kind: 'build'; ebookBookId: number; audiobookBookId: number }
  | { kind: 'settle'; state: BookCompletionState; reason: string | null; jobId: string | null };

/** How long both editions may sit unlinked, with nothing said why, before a person is asked. */
export const LINK_GRACE_MS = 15 * 60_000;

const ENDED = new Set(['failed', 'cancelled', 'rejected']);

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
    if (request && ENDED.has(request.status)) {
      return { kind: 'settle', state: 'failed', reason: `REQUEST_${request.status.toUpperCase()}`, jobId: null };
    }
  }

  const ebookBookId = landed(snapshot.ebookBookId, snapshot.ebookRequest);
  const audiobookBookId = landed(snapshot.audiobookBookId, snapshot.audiobookRequest);
  if (ebookBookId === null || audiobookBookId === null) return { kind: 'wait', state: 'waiting', ebookBookId, audiobookBookId };

  // The missing format landed beside the other one in the same book: nothing to link or pair.
  if (ebookBookId === audiobookBookId) return followBuild(snapshot, ebookBookId, audiobookBookId);

  if (!snapshot.linked) {
    // Both were on the shelf before anything was asked, so no import will link them: this does.
    if (!snapshot.ebookRequest && !snapshot.audiobookRequest) return { kind: 'link', ebookBookId, audiobookBookId };
    const refusal = [snapshot.ebookRequest?.failureCode, snapshot.audiobookRequest?.failureCode].find((code) => code?.startsWith('NOT_LINKED'));
    if (refusal) return { kind: 'settle', state: 'attention', reason: refusal, jobId: null };
    const since = snapshot.bothLandedAt ?? snapshot.now;
    if (snapshot.now.getTime() - since.getTime() >= LINK_GRACE_MS) return { kind: 'settle', state: 'attention', reason: 'NOT_LINKED', jobId: null };
    return { kind: 'wait', state: 'linking', ebookBookId, audiobookBookId };
  }

  if (snapshot.pairedEbookBookId !== ebookBookId) return { kind: 'pair', ebookBookId, audiobookBookId };
  return followBuild(snapshot, ebookBookId, audiobookBookId);
}

/** Queue the read-along unless one is under way or already made, then follow its job. */
function followBuild(snapshot: CompletionSnapshot, ebookBookId: number, audiobookBookId: number): CompletionStep {
  const job = snapshot.job;
  if (!job) {
    if (snapshot.readAlongMade) return { kind: 'settle', state: 'ready', reason: null, jobId: null };
    return { kind: 'build', ebookBookId, audiobookBookId };
  }
  switch (job.status) {
    case 'completed':
    case 'completed_with_warnings':
      return { kind: 'settle', state: 'ready', reason: null, jobId: job.id };
    case 'awaiting_review':
      return { kind: 'settle', state: 'review', reason: null, jobId: job.id };
    case 'queued':
    case 'processing':
      return { kind: 'settle', state: 'building', reason: null, jobId: job.id };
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
