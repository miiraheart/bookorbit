import { computed, onUnmounted, reactive, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { Permission, type DiscoverFillProgress, type DiscoverOverview, type DiscoverRefreshStatus, type DiscoverShelfKey } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { errorMessage } from '@/lib/api-json'
import { fetchDiscoverRefreshStatus, startDiscoverRefresh } from '../api/discover.api'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import { newerFill, shelfFilling, stoppedEarly } from '../lib/discoverFill'

const POLL_MS = 10_000

/**
 * The Discover pass as the page shows it, for everyone: how far the fill is, which shelves are still filling, and
 * how the last one ended, all read from the pass's run row. An admin also gets "Refresh now" and the site's own
 * words for a stop. While a pass runs the page looks again every 10 s and reloads once it ends.
 */
export function useDiscoverRefresh(overview: () => DiscoverOverview | null, reload: () => Promise<void>, reloadOverview: () => Promise<void>) {
  const { t } = useI18n()
  const { hasPermission } = usePermissions()
  const status = shallowRef<DiscoverRefreshStatus | null>(null)
  const starting = ref(false)
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false

  const allowed = computed(() => hasPermission(Permission.ManageMetadataConfig))
  /** The admin's own read of the row once it polled, unless the page has since loaded a newer pass. */
  const fill = computed<DiscoverFillProgress | null>(() => newerFill(status.value, overview()?.fill ?? null))
  const running = computed(() => starting.value || (fill.value?.running ?? false))
  const failedFeeds = computed(() => (overview()?.feeds ?? []).filter((feed) => feed.lastError !== null).length)
  const stoppedPass = computed(() => (stoppedEarly(fill.value) ? fill.value : null))

  function filling(shelf: DiscoverShelfKey): boolean {
    return shelfFilling(shelf, fill.value)
  }

  function schedule(): void {
    if (stopped || timer !== null) return
    timer = setTimeout(() => void poll(), POLL_MS)
  }

  async function read(): Promise<DiscoverFillProgress | null> {
    if (allowed.value) {
      status.value = await fetchDiscoverRefreshStatus()
      return status.value
    }
    await reloadOverview()
    return overview()?.fill ?? null
  }

  async function poll(): Promise<void> {
    timer = null
    let latest: DiscoverFillProgress | null
    try {
      latest = await read()
    } catch {
      schedule()
      return
    }
    if (latest?.running) {
      schedule()
      return
    }
    if (allowed.value && status.value) announce(status.value)
    await reload()
  }

  function announce(ended: DiscoverRefreshStatus): void {
    if (ended.errorCode) toast.warning(t(`${DISCOVER_MESSAGE_ROOT}.refreshStopped`, { reason: ended.stopReason ?? ended.errorCode }))
    else toast.success(t(`${DISCOVER_MESSAGE_ROOT}.refreshDone`, { ok: ended.feedsOk, failed: ended.feedsFailed }))
  }

  async function start(): Promise<void> {
    if (!allowed.value || running.value) return
    starting.value = true
    try {
      status.value = await startDiscoverRefresh()
      toast.success(t(`${DISCOVER_MESSAGE_ROOT}.refreshStarted`))
      schedule()
    } catch (reason) {
      toast.error(errorMessage(reason, 'discover.refreshFailed'))
    } finally {
      starting.value = false
    }
  }

  watch(
    () => overview()?.fill?.running === true,
    (fillRunning) => {
      if (fillRunning) schedule()
    },
    { immediate: true },
  )
  onUnmounted(() => {
    stopped = true
    if (timer !== null) clearTimeout(timer)
  })

  return reactive({ allowed, running, failedFeeds, status, fill, stoppedPass, filling, start })
}

export type DiscoverRefreshState = ReturnType<typeof useDiscoverRefresh>
