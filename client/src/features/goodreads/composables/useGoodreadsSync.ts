import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import { useIntervalFn } from '@vueuse/core'
import { toast } from 'vue-sonner'
import { GOODREADS_OWN_SOURCE_ID, type GoodreadsOverview, type GoodreadsSourceSummary } from '@bookorbit/types'
import { formatRelativeTimeFromNow } from '@/i18n/formatters'
import { errorMessage } from '@/lib/api-json'
import { requestGoodreadsSync } from '../api/goodreads.api'

interface GoodreadsSyncOptions {
  overview: Ref<GoodreadsOverview | null>
  sources: ComputedRef<GoodreadsSourceSummary[]>
  gt: (key: string, params?: Record<string, unknown>) => string
  loadOverview: () => Promise<void>
  loadRows: (append?: boolean) => Promise<void>
}

const KNOWN_SOURCE_ERRORS = new Set(['not_found', 'parse_suspect', 'budget_exceeded', 'unreachable', 'list_partial'])

/**
 * The Sync now button, its label, and the poll that follows both readers of Goodreads: the app's own
 * pass over followed lists (a run, also on the Jobs page), and the script outside the app that still
 * reads her own shelves and followed members.
 */
export function useGoodreadsSync({ overview, sources, gt, loadOverview, loadRows }: GoodreadsSyncOptions) {
  const syncing = ref(false)
  const run = computed(() => overview.value?.run ?? null)

  const syncLabel = computed(() => {
    const synced = overview.value?.lastSyncedAt
    return synced ? gt('lastSynced', { time: formatRelativeTimeFromNow(synced) }) : gt('neverSynced')
  })
  /** The script has a request it has not answered yet: her own shelves are older than the request. */
  const scriptPending = computed(() => {
    const requested = overview.value?.syncRequestedAt
    if (!requested) return null
    const synced = sources.value.find((entry) => entry.id === GOODREADS_OWN_SOURCE_ID)?.lastSyncedAt
    return !synced || requested > synced ? requested : null
  })
  const syncSpinning = computed(() => run.value?.status === 'running' || scriptPending.value !== null)
  const syncPending = computed(() => {
    if (run.value?.status === 'running') return gt('syncRunning', { done: run.value.sourcesDone, total: run.value.sourcesTotal })
    if (run.value?.status === 'paused') {
      return gt('syncPaused', { time: run.value.retryAt ? formatRelativeTimeFromNow(run.value.retryAt) : gt('syncPausedSoon') })
    }
    return scriptPending.value ? gt('syncPending', { time: formatRelativeTimeFromNow(scriptPending.value) }) : null
  })

  /** A source's last error in words: the app's error codes are translated, the script's messages shown as written. */
  function sourceErrorText(source: GoodreadsSourceSummary | null | undefined): string | null {
    if (!source?.lastError) return null
    const code = source.lastErrorCode
    return gt('sourceError', { error: code && KNOWN_SOURCE_ERRORS.has(code) ? gt(`sourceErrors.${code}`) : source.lastError })
  }

  async function handleSync() {
    syncing.value = true
    try {
      overview.value = await requestGoodreadsSync()
      toast.success(gt('syncQueued'))
    } catch (reason) {
      toast.error(errorMessage(reason, 'goodreads.syncFailed'))
    } finally {
      syncing.value = false
    }
  }

  /** Both readers write outside this page's requests, so the page polls until neither has work left. */
  const syncPoll = useIntervalFn(
    async () => {
      const before = run.value
      await loadOverview()
      if (syncPending.value) return
      syncPoll.pause()
      await loadRows(false)
      const after = run.value
      if (after && before && after.id === before.id && after.status === 'failed') {
        toast.error(gt('syncRunFailed'))
        return
      }
      const fresh = sources.value.reduce((sum, entry) => sum + entry.newCount, 0)
      toast.success(gt('syncDone', { count: fresh }))
    },
    10_000,
    { immediate: false },
  )
  watch(
    syncPending,
    (pending) => {
      if (pending) syncPoll.resume()
    },
    { immediate: true },
  )

  return { syncing, syncLabel, syncPending, syncSpinning, sourceErrorText, handleSync }
}
