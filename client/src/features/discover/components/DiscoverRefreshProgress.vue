<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { DiscoverRefreshStatus, DiscoverSourceKey } from '@bookorbit/types'
import { formatRelativeTimeFromNow } from '@/i18n/formatters'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'

/**
 * Where a refresh stands: while it runs, the feeds read of those expected, the sources done and the one
 * running; after it, when it ended and why it stopped, if it did.
 */
const props = defineProps<{ status: DiscoverRefreshStatus | null }>()

const { t } = useI18n()
const dt = (key: string, params: Record<string, unknown> = {}) => t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
const name = (key: DiscoverSourceKey) => dt(`sources.names.${key}`)

const line = computed(() => {
  const status = props.status
  if (!status || (!status.running && !status.finishedAt)) return null
  const read = status.feedsOk + status.feedsFailed
  if (status.running) {
    const parts = [
      status.source ? dt('progress.runningSource', { source: name(status.source) }) : dt('progress.running'),
      status.feedsPlanned > 0 ? dt('progress.feeds', { read, planned: Math.max(status.feedsPlanned, read) }) : dt('progress.feedsRead', { read }),
      ...status.doneSources.map((key) => dt('progress.done', { source: name(key) })),
      ...(status.currentSource ? [dt('progress.current', { source: name(status.currentSource) })] : []),
    ]
    return parts.join(', ')
  }
  const ended = dt('progress.ended', { time: formatRelativeTimeFromNow(status.finishedAt!), ok: status.feedsOk, failed: status.feedsFailed })
  return status.stopReason ? `${ended} ${dt('progress.stopped', { reason: status.stopReason })}` : ended
})
</script>

<template>
  <p v-if="line" class="text-xs text-muted-foreground" role="status" data-testid="discover-refresh-progress">{{ line }}</p>
</template>
