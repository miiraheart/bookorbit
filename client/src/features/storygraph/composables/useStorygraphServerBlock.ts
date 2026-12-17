import { computed } from 'vue'
import type { StorygraphServerBlock } from '@bookorbit/types'
import { formatUpcomingTime } from '@/i18n/formatters'
import { st } from '../i18n'
import { useStorygraphSettings } from './useStorygraphSettings'

function retryTime(block: StorygraphServerBlock): string | null {
  const retryAt = new Date(block.retryAt)
  return retryAt.getTime() > Date.now() ? formatUpcomingTime(retryAt) : null
}

/** The server-wide pause StoryGraph's bot check causes, worded for the sync card and for one book. */
export function useStorygraphServerBlock() {
  const { settings } = useStorygraphSettings()
  const block = computed(() => settings.value?.serverBlock ?? null)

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
