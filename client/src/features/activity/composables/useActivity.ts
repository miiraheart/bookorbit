import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { JOBS_VIEW_PERMISSIONS, Permission, type BookCompletion, type DiscoverRefreshStatus, type JobListItem } from '@bookorbit/types'

import { api } from '@/lib/api'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { listenToJobs } from '@/features/jobs/lib/jobs-socket'
import { actOnJobs } from '@/features/jobs/api/jobs.api'
import { activityTone, buildActivity, dismissableIds, splitFailures } from '../lib/activity'

export const ACTIVITY_REFRESH_GAP_MS = 1_500
export const ACTIVITY_POLL_OPEN_MS = 8_000
export const ACTIVITY_POLL_CLOSED_MS = 30_000
const JOB_LIMIT = 30

async function readJson<T>(path: string): Promise<T | null> {
  try {
    const res = await api(path)
    return res.ok ? ((await res.json()) as T) : null
  } catch {
    return null
  }
}

/**
 * The work under way for the floating activity orb: the viewer's queued and running jobs, their
 * open "complete"s and, for those who run it, the Discover fill. Read again on every job change
 * while the popup is open, on status changes otherwise, and on a slow timer for what pushes nothing.
 */
export function useActivity(open: Ref<boolean>) {
  const { hasPermission } = usePermissions()
  const canJobs = computed(() => JOBS_VIEW_PERMISSIONS.some((permission) => hasPermission(permission)))
  const canComplete = computed(() => hasPermission(Permission.BookRequestAccess))
  const canDiscover = computed(() => hasPermission(Permission.ManageMetadataConfig))
  const allowed = computed(() => canJobs.value || canComplete.value || canDiscover.value)

  const jobs = ref<JobListItem[]>([])
  const failedJobs = ref<JobListItem[]>([])
  const completions = ref<BookCompletion[]>([])
  const discover = ref<DiscoverRefreshStatus | null>(null)
  const entries = computed(() => buildActivity(jobs.value, completions.value, discover.value))
  const failures = computed(() => splitFailures(failedJobs.value))
  const tone = computed(() => activityTone(entries.value, failures.value.recent.length))
  const dismissing = ref(false)

  let reading = false
  let again = false
  let gapTimer: ReturnType<typeof setTimeout> | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let stopListening: (() => void) | null = null

  async function read(): Promise<void> {
    if (reading) {
      again = true
      return
    }
    reading = true
    try {
      const [queue, failed, done, fill] = await Promise.all([
        canJobs.value ? readJson<{ items: JobListItem[] }>(`/api/v1/jobs?view=queue&scope=mine&limit=${JOB_LIMIT}`) : null,
        canJobs.value ? readJson<{ items: JobListItem[] }>(`/api/v1/jobs?view=failed&scope=mine&limit=${JOB_LIMIT}`) : null,
        canComplete.value ? readJson<BookCompletion[]>('/api/v1/book-completions') : null,
        canDiscover.value ? readJson<DiscoverRefreshStatus>('/api/v1/admin/discover/refresh') : null,
      ])
      if (queue) jobs.value = queue.items
      if (failed) failedJobs.value = failed.items
      if (done) completions.value = done
      discover.value = fill
    } finally {
      reading = false
      if (again) {
        again = false
        schedule()
      }
    }
  }

  /** Dismisses every older failure the Jobs area lets this viewer dismiss, through its own route. */
  async function dismissOlder(): Promise<void> {
    const ids = dismissableIds(failures.value.older)
    if (ids.length === 0 || dismissing.value) return
    dismissing.value = true
    try {
      await actOnJobs({ action: 'dismiss', ids })
    } catch {
      // The next read shows whatever is still there.
    } finally {
      dismissing.value = false
      void read()
    }
  }

  function schedule(): void {
    if (gapTimer) return
    gapTimer = setTimeout(() => {
      gapTimer = null
      void read()
    }, ACTIVITY_REFRESH_GAP_MS)
  }

  function poll(): void {
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = setInterval(() => void read(), open.value ? ACTIVITY_POLL_OPEN_MS : ACTIVITY_POLL_CLOSED_MS)
  }

  function start(): void {
    if (stopListening) return
    stopListening = canJobs.value
      ? listenToJobs({
          changed: (event) => {
            if (event.state || open.value) schedule()
          },
          live: () => undefined,
        })
      : () => undefined
    poll()
    void read()
  }

  function stop(): void {
    stopListening?.()
    stopListening = null
    if (gapTimer) clearTimeout(gapTimer)
    gapTimer = null
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = null
  }

  watch(allowed, (yes) => (yes ? start() : stop()), { immediate: true })
  watch(open, (isOpen) => {
    if (!stopListening) return
    poll()
    if (isOpen) void read()
  })
  onBeforeUnmount(stop)

  return { entries, tone, allowed, failures, dismissing, dismissOlder }
}
