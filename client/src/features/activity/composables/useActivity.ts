import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { JOBS_VIEW_PERMISSIONS, type JobListItem } from '@bookorbit/types'

import { api } from '@/lib/api'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { listenToJobs } from '@/features/jobs/lib/jobs-socket'
import { actOnJobs } from '@/features/jobs/api/jobs.api'
import { activityTone, buildActivity, dismissableIds, splitFailures } from '../lib/activity'

export const ACTIVITY_REFRESH_GAP_MS = 1_500
/** Only while the jobs socket is down: nothing then says what changed. */
export const ACTIVITY_POLL_MS = 60_000
const JOB_LIMIT = 30

/**
 * The work under way for the floating activity orb: the viewer's Jobs queue, "complete" books and
 * the Discover fill included. Read again when the jobs socket says a job changed status, and on
 * every change while the popup is open, so progress moves there. Polled only while the socket is down.
 */
export function useActivity(open: Ref<boolean>) {
  const { hasPermission } = usePermissions()
  const allowed = computed(() => JOBS_VIEW_PERMISSIONS.some((permission) => hasPermission(permission)))

  const jobs = ref<JobListItem[]>([])
  const failedJobs = ref<JobListItem[]>([])
  const entries = computed(() => buildActivity(jobs.value))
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
      const [queue, failed] = await Promise.all([readView('queue'), readView('failed')])
      if (queue) jobs.value = queue
      if (failed) failedJobs.value = failed
    } catch {
      // Best effort: the next change or poll reads it again.
    } finally {
      reading = false
      if (again) {
        again = false
        schedule()
      }
    }
  }

  async function readView(view: 'queue' | 'failed'): Promise<JobListItem[] | null> {
    const res = await api(`/api/v1/jobs?view=${view}&scope=mine&limit=${JOB_LIMIT}`)
    return res.ok ? ((await res.json()) as { items: JobListItem[] }).items : null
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

  function setPolling(on: boolean): void {
    if (on && !pollTimer) pollTimer = setInterval(() => void read(), ACTIVITY_POLL_MS)
    if (!on && pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }

  function start(): void {
    if (stopListening) return
    setPolling(true)
    stopListening = listenToJobs({
      changed: (event) => {
        if (event.state || open.value) schedule()
      },
      live: (live) => {
        setPolling(!live)
        if (live) schedule()
      },
    })
    void read()
  }

  function stop(): void {
    stopListening?.()
    stopListening = null
    if (gapTimer) clearTimeout(gapTimer)
    gapTimer = null
    setPolling(false)
  }

  watch(allowed, (yes) => (yes ? start() : stop()), { immediate: true })
  watch(open, (isOpen) => {
    if (isOpen && stopListening) void read()
  })
  onBeforeUnmount(stop)

  return { entries, tone, allowed, failures, dismissing, dismissOlder }
}
