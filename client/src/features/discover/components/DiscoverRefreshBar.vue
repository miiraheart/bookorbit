<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { RefreshCw } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { formatRelativeTimeFromNow } from '@/i18n/formatters'
import type { DiscoverRefreshState } from '../composables/useDiscoverRefresh'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import DiscoverRefreshProgress from './DiscoverRefreshProgress.vue'

/** When the lists last changed; for an admin, how many failed and "Refresh now". */
const props = defineProps<{ refreshedAt: string | null; refresh: DiscoverRefreshState }>()

const { t } = useI18n()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}

const updatedText = computed(() =>
  props.refreshedAt ? dt('refreshedAt', { time: formatRelativeTimeFromNow(props.refreshedAt) }) : dt('neverRefreshed'),
)

function handleRefresh() {
  void props.refresh.start()
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" data-testid="discover-status">
    <span>{{ updatedText }}</span>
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
      <DiscoverRefreshProgress class="basis-full" :status="refresh.status" />
    </template>
  </div>
</template>
