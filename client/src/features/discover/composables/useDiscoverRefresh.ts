import { computed, onUnmounted, reactive, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { Permission, type DiscoverOverview, type DiscoverRefreshStatus, type DiscoverSourceKey } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { errorMessage } from '@/lib/api-json'
import { fetchDiscoverRefreshStatus, refreshDiscoverSource, startDiscoverRefresh } from '../api/discover.api'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'

const POLL_MS = 10_000

/**
 * The admin "Refresh now" and "Refresh this source": starts a run, then watches it until it ends and hands
 * the page back to `reload`. The last run's status is read once at start, for the progress line. Nothing here
 * runs for a user who may not refresh.
 */
export function useDiscoverRefresh(overview: () => DiscoverOverview | null, reload: () => Promise<void>) {
  const { t } = useI18n()
  const { hasPermission } = usePermissions()
  const status = shallowRef<DiscoverRefreshStatus | null>(null)
  const starting = ref(false)
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false

  const allowed = computed(() => hasPermission(Permission.ManageMetadataConfig))
  const running = computed(() => starting.value || (status.value?.running ?? overview()?.refreshing ?? false))
  const failedFeeds = computed(() => (overview()?.feeds ?? []).filter((feed) => feed.lastError !== null).length)

  function schedule(): void {
    if (stopped || timer !== null) return
    timer = setTimeout(() => void poll(), POLL_MS)
  }

  async function poll(quiet = false): Promise<void> {
    timer = null
    try {
      status.value = await fetchDiscoverRefreshStatus()
    } catch {
      if (!quiet) schedule()
      return
    }
    if (status.value.running) {
      schedule()
      return
    }
    if (quiet) return
    const { feedsOk, feedsFailed, stopReason } = status.value
    if (stopReason) toast.warning(t(`${DISCOVER_MESSAGE_ROOT}.refreshStopped`, { reason: stopReason }))
    else toast.success(t(`${DISCOVER_MESSAGE_ROOT}.refreshDone`, { ok: feedsOk, failed: feedsFailed }))
    try {
      await reload()
    } catch (reason) {
      toast.error(errorMessage(reason, `${DISCOVER_MESSAGE_ROOT}.sources.failed`))
    }
  }

  async function start(source?: DiscoverSourceKey): Promise<void> {
    if (!allowed.value || running.value) return
    starting.value = true
    try {
      status.value = source ? await refreshDiscoverSource(source) : await startDiscoverRefresh()
      toast.success(t(`${DISCOVER_MESSAGE_ROOT}.refreshStarted`))
      schedule()
    } catch (reason) {
      toast.error(errorMessage(reason, 'discover.refreshFailed'))
    } finally {
      starting.value = false
    }
  }

  watch(
    () => overview()?.refreshing === true,
    (refreshing) => {
      if (refreshing && allowed.value) schedule()
    },
    { immediate: true },
  )
  if (allowed.value) void poll(true)
  onUnmounted(() => {
    stopped = true
    if (timer !== null) clearTimeout(timer)
  })

  return reactive({ allowed, running, failedFeeds, status, start })
}

export type DiscoverRefreshState = ReturnType<typeof useDiscoverRefresh>
