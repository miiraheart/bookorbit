import { computed, getCurrentScope, onScopeDispose, watch } from 'vue'
import type { StorygraphServerBlock } from '@bookorbit/types'
import { formatUpcomingTime } from '@/i18n/formatters'
import { st } from '../i18n'
import { useStorygraphSettings } from './useStorygraphSettings'

/** The server resumes on its own at `retryAt`; the settings are read again a little after, to see whether it did. */
const RECHECK_AFTER_MS = 5_000

function retryTime(block: StorygraphServerBlock): string | null {
  const retryAt = new Date(block.retryAt)
  return retryAt.getTime() > Date.now() ? formatUpcomingTime(retryAt) : null
}

/** The server-wide pause StoryGraph's bot check causes, worded for the sync card and for one book. */
export function useStorygraphServerBlock() {
  const { settings, fetchSettings } = useStorygraphSettings()
  const block = computed(() => settings.value?.serverBlock ?? null)

  let recheck: ReturnType<typeof setTimeout> | null = null
  function clearRecheck(): void {
    if (recheck) clearTimeout(recheck)
    recheck = null
  }
  watch(
    () => block.value?.retryAt ?? null,
    (retryAt) => {
      clearRecheck()
      if (!retryAt) return
      recheck = setTimeout(() => void fetchSettings(), Math.max(0, Date.parse(retryAt) - Date.now()) + RECHECK_AFTER_MS)
    },
    { immediate: true },
  )
  if (getCurrentScope()) onScopeDispose(clearRecheck)

  const worded = (timedKey: string, soonKey: string) =>
    computed(() => {
      if (!block.value) return null
      const time = retryTime(block.value)
      return time ? st(timedKey, { time }) : st(soonKey)
    })
  const notice = worded('serverBlock.notice', 'serverBlock.noticeSoon')
  const bookNotice = worded('serverBlock.book', 'serverBlock.bookSoon')

  return { block, notice, bookNotice }
}
