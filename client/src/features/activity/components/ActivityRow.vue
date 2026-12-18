<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { BookCheck, Compass } from '@lucide/vue'

import { BULK_REQUEST_MESSAGE_ROOT, installBulkRequestMessages } from '@/features/bulk-request/i18n'
import { useBookRequestProgress } from '@/features/book-requests/composables/useBookRequestProgress'
import JobStatusBadge from '@/features/jobs/components/JobStatusBadge.vue'
import { jobPhaseText, jobSubjectLabel } from '@/features/jobs/lib/job-copy'
import { jobProgress, jobTypeIcon } from '@/features/jobs/lib/job-presentation'
import { jobAiUse } from '@/features/jobs/lib/job-ai'
import AiBadge from './AiBadge.vue'
import { formatNumber } from '@/i18n/formatters'
import { releaseRouteParts } from '@/features/book-requests/releaseRoute'
import { useActivityText } from '../i18n'
import { completeRequestIds, type ActivityEntry } from '../lib/activity'

const props = defineProps<{ entry: ActivityEntry }>()
const emit = defineEmits<{ navigate: [] }>()
const at = useActivityText()
const { t } = useI18n()
installBulkRequestMessages()

const { progressByRequest } = useBookRequestProgress()

const job = computed(() => (props.entry.kind === 'job' ? props.entry.job : null))
const isComplete = computed(() => job.value?.type === 'book-complete')
const icon = computed(() => {
  if (isComplete.value) return BookCheck
  if (props.entry.kind === 'discover') return Compass
  return jobTypeIcon(props.entry.job.type)
})
const title = computed(() => {
  if (props.entry.kind === 'discover') return at('discover')
  return jobSubjectLabel(props.entry.job)
})
const aiUse = computed(() => (job.value ? jobAiUse(job.value) : null))
const link = computed(() => job.value?.subject.url ?? null)
const percent = computed(() => {
  const fraction = job.value ? jobProgress(job.value) : null
  return fraction === null ? null : Math.round(fraction * 100)
})
/** A download names its source and client in the words the request uses: "C411 · Torrent · qBittorrent". */
const route = computed(() => {
  const value = job.value?.extra?.route
  return value ? releaseRouteParts(t, value).join(' · ') : null
})
/** Each half of a "complete" that is downloading, live from the requests socket, as the book page says it. */
const halfLines = computed(() => {
  if (!job.value) return []
  return completeRequestIds(job.value).flatMap(({ mediaKind, requestId }) => {
    const tick = progressByRequest.value[requestId]
    if (tick?.status !== 'downloading') return []
    const format = t(`${BULK_REQUEST_MESSAGE_ROOT}.mediaKind.${mediaKind}`)
    return [{ key: mediaKind, text: `${format}: ${t(`${BULK_REQUEST_MESSAGE_ROOT}.live.downloading`, { percent: tick.progressPercent })}` }]
  })
})
const detail = computed(() => {
  if (props.entry.kind === 'discover') return at('discoverLists', { count: props.entry.status.feedsOk })
  if (!job.value) return null
  const phase = jobPhaseText(job.value)
  if (phase && percent.value !== null) return `${phase}, ${formatNumber(percent.value)}%`
  return phase
})

function handleNavigate(): void {
  emit('navigate')
}
</script>

<template>
  <li class="flex gap-2.5 px-3 py-2.5" data-testid="activity-row" :data-entry-id="entry.id">
    <component :is="icon" class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    <div class="min-w-0 flex-1 space-y-1">
      <div class="flex min-w-0 items-center gap-2">
        <RouterLink
          v-if="link"
          :to="link"
          class="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          @click="handleNavigate"
        >
          {{ title }}
        </RouterLink>
        <span v-else class="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{{ title }}</span>
        <AiBadge v-if="aiUse" :use="aiUse" />
        <JobStatusBadge v-if="job" :status="job.status" />
        <span
          v-else-if="isComplete"
          class="inline-flex h-[22px] shrink-0 items-center rounded-full border border-primary/40 bg-primary/10 px-2 text-xs font-medium text-primary"
        >
          {{ at('getComplete') }}
        </span>
      </div>
      <p v-for="line in halfLines" :key="line.key" class="truncate text-xs text-muted-foreground" data-testid="activity-complete-half">
        {{ line.text }}
      </p>
      <p v-if="detail" class="truncate text-xs text-muted-foreground">{{ detail }}</p>
      <p v-if="route" class="truncate text-xs text-muted-foreground" data-testid="activity-route">{{ route }}</p>
      <div
        v-if="percent !== null"
        class="h-1 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        :aria-valuenow="percent"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-label="title"
      >
        <div class="h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none" :style="{ width: `${percent}%` }" />
      </div>
    </div>
  </li>
</template>
