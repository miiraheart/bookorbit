import type { BookCompletion, JobListItem } from '@bookorbit/types'

export type ActivityEntry =
  | { kind: 'completion'; id: string; job: JobListItem; completion: BookCompletion }
  | { kind: 'job'; id: string; job: JobListItem }

export type ActivityTone = 'running' | 'waiting' | 'failed' | 'idle'

const REQUEST_URL = /^\/requests\/(\d+)$/

/**
 * A "complete" already shows its own downloads and read-along, so the jobs it started are left out
 * rather than listed twice. A download row names its request only through the page it opens.
 */
function coveredByCompletion(job: JobListItem, completions: readonly BookCompletion[]): boolean {
  if (job.type === 'read-along') return completions.some((completion) => completion.readAlongJobId !== null && job.id === `read-along:${completion.readAlongJobId}`)
  if (job.type !== 'request-download') return false
  const requestId = Number(REQUEST_URL.exec(job.subject.url ?? '')?.[1] ?? Number.NaN)
  return completions.some((completion) => completion.ebook.requestId === requestId || completion.audiobook.requestId === requestId)
}

/** Everything in the viewer's queue, "complete"s first, then jobs running before jobs waiting. */
export function buildActivity(jobs: readonly JobListItem[]): ActivityEntry[] {
  const completions: ActivityEntry[] = jobs.flatMap((job) =>
    job.type === 'book-complete' && job.extra?.completion ? [{ kind: 'completion' as const, id: job.id, job, completion: job.extra.completion }] : [],
  )
  const covered = completions.flatMap((entry) => (entry.kind === 'completion' ? [entry.completion] : []))
  const others = jobs.filter((job) => !(job.type === 'book-complete' && job.extra?.completion) && !coveredByCompletion(job, covered))
  const running = others.filter((job) => job.status === 'running')
  const waiting = others.filter((job) => job.status !== 'running')
  return [...completions, ...[...running, ...waiting].map((job): ActivityEntry => ({ kind: 'job', id: job.id, job }))]
}

export function activityTone(entries: readonly ActivityEntry[], failed: number): ActivityTone {
  if (entries.some((entry) => entry.job.status === 'running')) return 'running'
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
