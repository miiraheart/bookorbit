import type { DiscoverRefreshStatus, JobListItem } from '@bookorbit/types'

export type ActivityEntry = { kind: 'discover'; id: string; status: DiscoverRefreshStatus } | { kind: 'job'; id: string; job: JobListItem }

export type ActivityTone = 'running' | 'waiting' | 'failed' | 'idle'

const REQUEST_URL = /^\/requests\/(\d+)$/

/** The requests an open "complete" row names, each with its format; an ended row names none. */
export function completeRequestIds(job: JobListItem): { mediaKind: 'ebook' | 'audiobook'; requestId: number }[] {
  if (job.type !== 'book-complete' || !job.extra) return []
  const halves: { mediaKind: 'ebook' | 'audiobook'; requestId: number | undefined }[] = [
    { mediaKind: 'ebook', requestId: job.extra.ebookRequestId },
    { mediaKind: 'audiobook', requestId: job.extra.audiobookRequestId },
  ]
  return halves.filter((half): half is { mediaKind: 'ebook' | 'audiobook'; requestId: number } => half.requestId !== undefined)
}

/** A "complete" shows its own downloads, so the download rows of its requests are not listed twice. */
function coveredByComplete(job: JobListItem, followed: ReadonlySet<number>): boolean {
  if (job.type !== 'request-download') return false
  const requestId = Number(REQUEST_URL.exec(job.subject.url ?? '')?.[1] ?? Number.NaN)
  return followed.has(requestId)
}

/** Everything under way: "complete"s first, then the Discover fill, then jobs running before jobs waiting. */
export function buildActivity(jobs: readonly JobListItem[], discover: DiscoverRefreshStatus | null): ActivityEntry[] {
  const completes = jobs.filter((job) => job.type === 'book-complete')
  const followed = new Set(completes.flatMap((job) => completeRequestIds(job).map((half) => half.requestId)))
  const others = jobs.filter((job) => job.type !== 'book-complete' && !coveredByComplete(job, followed))
  const running = others.filter((job) => job.status === 'running')
  const waiting = others.filter((job) => job.status !== 'running')
  return [
    ...completes.map((job): ActivityEntry => ({ kind: 'job', id: job.id, job })),
    ...(discover?.running ? [{ kind: 'discover', id: 'discover', status: discover } as const] : []),
    ...[...running, ...waiting].map((job): ActivityEntry => ({ kind: 'job', id: job.id, job })),
  ]
}

function isRunning(entry: ActivityEntry): boolean {
  return entry.kind === 'discover' || entry.job.status === 'running'
}

export function activityTone(entries: readonly ActivityEntry[], failed: number): ActivityTone {
  if (entries.some(isRunning)) return 'running'
  if (entries.length > 0) return 'waiting'
  return failed > 0 ? 'failed' : 'idle'
}

const RECENT_FAILURE_MS = 24 * 60 * 60 * 1000

/** Failures from the last day colour the orb; older ones are only counted in the popup. */
export function splitFailures(failed: readonly JobListItem[], now = Date.now()): { recent: JobListItem[]; older: JobListItem[] } {
  const isRecent = (job: JobListItem) => now - Date.parse(job.finishedAt ?? job.createdAt) < RECENT_FAILURE_MS
  return { recent: failed.filter(isRecent), older: failed.filter((job) => !isRecent(job)) }
}

/** The older failures that the Jobs area lets this viewer dismiss. */
export function dismissableIds(jobs: readonly JobListItem[]): string[] {
  return jobs.filter((job) => job.actions.includes('dismiss')).map((job) => job.id)
}

/** Badge text: the count, capped so it fits the orb. */
export function badgeText(count: number): string {
  return count > 99 ? '99+' : String(count)
}
