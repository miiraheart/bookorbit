<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Loader2 } from '@lucide/vue'
import type { ReadingSessionListItem } from '@bookorbit/types'
import SessionRow from './SessionRow.vue'
import { formatDayWithWeekday, formatReadingTime } from '../lib/history-format'
import { groupSessionsByDay } from '../lib/session-days'

const props = defineProps<{ sessions: ReadingSessionListItem[]; hasMore: boolean; loading: boolean }>()
const emit = defineEmits<{ loadMore: [] }>()

const { t } = useI18n()

const days = computed(() =>
  groupSessionsByDay(props.sessions).map((day) => ({
    ...day,
    label: formatDayWithWeekday(day.key),
    time: formatReadingTime(
      day.sessions.reduce((sum, session) => sum + session.durationSeconds, 0),
      t,
    ),
  })),
)

function handleLoadMore() {
  emit('loadMore')
}
</script>

<template>
  <div>
    <section v-for="day in days" :key="day.key" :aria-label="day.label" data-test="session-day">
      <div class="flex items-baseline gap-2.5 pt-3 pb-1">
        <h3 class="text-[10px] font-bold tracking-[0.13em] whitespace-nowrap text-foreground uppercase" data-test="session-day-label">{{ day.label }}</h3>
        <span class="h-px flex-1 self-center bg-border" aria-hidden="true" />
        <span v-if="day.time" class="shrink-0 text-[10.5px] font-semibold whitespace-nowrap text-muted-foreground tabular-nums">{{ day.time }}</span>
      </div>
      <ul class="divide-y divide-border">
        <SessionRow v-for="session in day.sessions" :key="session.id" :session="session" />
      </ul>
    </section>
    <div v-if="hasMore" class="flex justify-center py-4">
      <button
        type="button"
        data-test="sessions-load-more"
        class="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-sm text-foreground transition-colors hover:bg-accent disabled:opacity-60"
        :disabled="loading"
        @click="handleLoadMore"
      >
        <Loader2 v-if="loading" class="size-3.5 animate-spin" aria-hidden="true" />
        {{ t('readingHistory.sessions.loadMore') }}
      </button>
    </div>
  </div>
</template>
