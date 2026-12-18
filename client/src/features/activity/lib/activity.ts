import { BOOK_COMPLETION_TERMINAL_STATES, type BookCompletion, type DiscoverRefreshStatus, type JobListItem } from '@bookorbit/types'

export type ActivityEntry =
  | { kind: 'completion'; id: string; completion: BookCompletion }
  | { kind: 'discover'; id: string; status: DiscoverRefreshStatus }
  | { kind: 'job'; id: string; job: JobListItem }

export type ActivityTone = 'running' | 'waiting' | 'failed' | 'idle'

const REQUEST_URL = /^\/requests\/(\d+)$/
/** The server stops carrying a "complete" on after a month, so an older one is not under way. */
const STALE_MS = 30 * 24 * 60 * 60 * 1000

export function openCompletions(completions: readonly BookCompletion[], now = Date.now()): BookCompletion[] {
  return completions.filter(
    (completion) => !BOOK_COMPLETION_TERMINAL_STATES.includes(completion.state) && now - Date.parse(completion.updatedAt) < STALE_MS,
  )
}

/**
 * A "complete" already shows its own downloads and read-along, so the jobs it started are left out
 * rather than listed twice. A download row names its request only through the page it opens.
 */
function coveredByCompletion(job: JobListItem, completions: readonly BookCompletion[]): boolean {
  if (job.type === 'read-along')
    return completions.some((completion) => completion.readAlongJobId !== null && job.id === `read-along:${completion.readAlongJobId}`)
  if (job.type !== 'request-download') return false
  const requestId = Number(REQUEST_URL.exec(job.subject.url ?? '')?.[1] ?? Number.NaN)
  return completions.some((completion) => completion.ebook.requestId === requestId || completion.audiobook.requestId === requestId)
}

/** Everything under way, "complete"s first, then the Discover fill, then jobs running before jobs waiting. */
export function buildActivity(
  jobs: readonly JobListItem[],
  completions: readonly BookCompletion[],
  discover: DiscoverRefreshStatus | null,
  now = Date.now(),
): ActivityEntry[] {
  const open = openCompletions(completions, now)
  const shown = jobs.filter((job) => !coveredByCompletion(job, open))
  const running = shown.filter((job) => job.status === 'running')
  const waiting = shown.filter((job) => job.status !== 'running')
  return [
    ...open.map((completion): ActivityEntry => ({ kind: 'completion', id: `completion:${completion.id}`, completion })),
    ...(discover?.running ? [{ kind: 'discover', id: 'discover', status: discover } as const] : []),
    ...[...running, ...waiting].map((job): ActivityEntry => ({ kind: 'job', id: job.id, job })),
  ]
}

function isRunning(entry: ActivityEntry): boolean {
  if (entry.kind === 'job') return entry.job.status === 'running'
  if (entry.kind === 'completion') return isStepMoving(entry.completion) || isHalfMoving(entry.completion)
  return true
}

function isStepMoving(completion: BookCompletion): boolean {
  return completion.state === 'linking' || completion.state === 'pairing' || completion.state === 'building'
}

function isHalfMoving(completion: BookCompletion): boolean {
  return [completion.ebook, completion.audiobook].some((half) => half.download?.status === 'downloading' || half.status === 'searching')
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
