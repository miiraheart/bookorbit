<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { BookOpen, Headphones } from '@lucide/vue'
import { READING_SESSION_SOURCE_BUCKET_LABELS, type ReadingSessionListItem } from '@bookorbit/types'
import { formatDate, formatList, formatPercent } from '@/i18n/formatters'
import HistoryCover from './HistoryCover.vue'
import { formatReadingTime } from '../lib/history-format'
import { sourceBucketColor } from '../lib/read-facts'

const props = defineProps<{ session: ReadingSessionListItem }>()

const { t } = useI18n()

const coverItem = computed(() => ({ ...props.session, removedAt: null }))
const bookRoute = computed(() => ({ name: 'book-detail', params: { bookId: props.session.bookId } }))
const title = computed(() => props.session.title?.trim() || t('readingHistory.row.untitled'))
const authors = computed(() => formatList(props.session.authors))
const listening = computed(() => props.session.sessionType !== 'read')
const kindLabel = computed(() => t(`readingHistory.sessions.kind.${props.session.sessionType}`))
const startTime = computed(() => formatDate(new Date(props.session.startedAt), { hour: 'numeric', minute: '2-digit' }))
const duration = computed(() => formatReadingTime(props.session.durationSeconds, t) ?? t('readingHistory.duration.underMinute'))
const progress = computed(() => (props.session.endProgress === null ? null : formatPercent(props.session.endProgress / 100)))
const sourceLabel = computed(() => READING_SESSION_SOURCE_BUCKET_LABELS[props.session.source])
const sourceColor = computed(() => sourceBucketColor(props.session.source))
</script>

<template>
  <li class="grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 py-2 sm:grid-cols-[2.5rem_minmax(0,1fr)_auto]" data-test="session-row">
    <HistoryCover :item="coverItem" class="row-span-2 h-[60px] w-10 rounded-xs sm:row-span-1" />
    <div class="min-w-0">
      <RouterLink :to="bookRoute" class="line-clamp-1 text-sm font-semibold text-foreground transition-colors hover:text-primary">{{ title }}</RouterLink>
      <p v-if="authors" class="truncate text-xs text-muted-foreground">{{ authors }}</p>
    </div>
    <div class="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground sm:col-start-3 sm:justify-end">
      <span class="inline-flex items-center gap-1" data-test="session-kind">
        <Headphones v-if="listening" class="size-3" aria-hidden="true" />
        <BookOpen v-else class="size-3" aria-hidden="true" />
        {{ kindLabel }}
      </span>
      <span class="tabular-nums" data-test="session-start">{{ startTime }}</span>
      <span class="font-semibold text-foreground tabular-nums" data-test="session-duration">{{ duration }}</span>
      <span v-if="progress" class="tabular-nums" data-test="session-progress" :title="t('readingHistory.sessions.progressTitle')">{{ progress }}</span>
      <span class="inline-flex items-center gap-1" data-test="session-source">
        <span class="size-1.5 rounded-full" :style="{ backgroundColor: sourceColor }" aria-hidden="true" />
        {{ sourceLabel }}
      </span>
    </div>
  </li>
</template>
