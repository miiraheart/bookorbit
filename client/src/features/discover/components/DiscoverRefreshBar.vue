<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { RefreshCw } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { formatRelativeTimeFromNow } from '@/i18n/formatters'
import type { DiscoverRefreshState } from '../composables/useDiscoverRefresh'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import { fillCounts } from '../lib/discoverFill'

/**
 * When the lists last changed, how far a running fill is and what it reads now, and why the last one stopped
 * early; for an admin, how many lists failed and "Refresh now".
 */
const props = defineProps<{ refreshedAt: string | null; refresh: DiscoverRefreshState }>()

const { t, te } = useI18n()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}

const updatedText = computed(() => (props.refreshedAt ? dt('refreshedAt', { time: formatRelativeTimeFromNow(props.refreshedAt) }) : dt('neverRefreshed')))

const progressText = computed(() => {
  const fill = props.refresh.fill
  if (!fill?.running) return null
  const { done, total } = fillCounts(fill)
  const counted = total > 0 ? dt('fill.progress', { done, total }) : dt('fill.starting')
  return fill.currentSource ? `${counted} · ${dt('fill.reading', { source: dt(`sources.names.${fill.currentSource}`) })}` : counted
})

/** The Jobs page's own words for how a refresh ended, so the reason reads the same in both places. */
const stoppedText = computed(() => {
  const code = props.refresh.stoppedPass?.errorCode
  if (!code) return null
  const key = `jobsArea.types.discover-refresh.reasons.${code}`
  return te(key) ? t(key) : t('jobsArea.types.discover-refresh.failedDefault')
})

function handleRefresh() {
  void props.refresh.start()
}
</script>

<template>
  <div class="flex flex-col gap-1" data-testid="discover-status">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span v-if="progressText" class="text-foreground" data-testid="discover-fill-progress">{{ progressText }}</span>
      <span v-else>{{ updatedText }}</span>
      <template v-if="refresh.allowed">
        <RouterLink
          v-if="refresh.failedFeeds > 0"
          :to="{ name: 'settings-account-discover' }"
          class="underline-offset-2 hover:text-foreground hover:underline"
          data-testid="discover-feeds-failed"
          >{{ dt('feedsFailed', { count: refresh.failedFeeds }) }}</RouterLink
        >
        <Button size="sm" variant="outline" :disabled="refresh.running" data-testid="discover-refresh" @click="handleRefresh">
          <RefreshCw class="size-3.5" :class="refresh.running ? 'animate-spin' : ''" aria-hidden="true" />
          {{ refresh.running ? dt('refreshing') : dt('refreshNow') }}
        </Button>
      </template>
    </div>
    <p v-if="stoppedText" class="text-xs text-warning" data-testid="discover-fill-stopped">{{ dt('fill.lastStopped', { reason: stoppedText }) }}</p>
  </div>
</template>
