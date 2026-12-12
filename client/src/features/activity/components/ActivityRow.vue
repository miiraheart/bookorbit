<script setup lang="ts">
import { computed } from 'vue'

import CompletionLiveLines from '@/features/bulk-request/components/CompletionLiveLines.vue'
import { installBulkRequestMessages } from '@/features/bulk-request/i18n'
import JobStatusBadge from '@/features/jobs/components/JobStatusBadge.vue'
import { jobPhaseText, jobSubjectLabel } from '@/features/jobs/lib/job-copy'
import { jobProgress, jobTypeIcon } from '@/features/jobs/lib/job-presentation'
import { jobAiUse } from '@/features/jobs/lib/job-ai'
import AiBadge from './AiBadge.vue'
import { formatNumber } from '@/i18n/formatters'
import { useActivityText } from '../i18n'
import type { ActivityEntry } from '../lib/activity'

const props = defineProps<{ entry: ActivityEntry }>()
const emit = defineEmits<{ navigate: [] }>()
const at = useActivityText()
installBulkRequestMessages()

const NO_TICKS = {}

const job = computed(() => props.entry.job)
const completion = computed(() => (props.entry.kind === 'completion' ? props.entry.completion : null))
const icon = computed(() => jobTypeIcon(job.value.type))
const title = computed(() => jobSubjectLabel(job.value))
const aiUse = computed(() => (completion.value ? null : jobAiUse(job.value)))
const link = computed(() => job.value.subject.url)
const percent = computed(() => {
  const fraction = completion.value ? null : jobProgress(job.value)
  return fraction === null ? null : Math.round(fraction * 100)
})
const detail = computed(() => {
  const phase = jobPhaseText(job.value)
  if (phase && percent.value !== null) return `${phase}, ${formatNumber(percent.value)}%`
  return phase
})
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
          @click="emit('navigate')"
        >
          {{ title }}
        </RouterLink>
        <span v-else class="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{{ title }}</span>
        <AiBadge v-if="aiUse" :use="aiUse" />
        <JobStatusBadge v-if="!completion" :status="job.status" />
        <span
          v-else
          class="inline-flex h-[22px] shrink-0 items-center rounded-full border border-primary/40 bg-primary/10 px-2 text-xs font-medium text-primary"
        >
          {{ at('getComplete') }}
        </span>
      </div>
      <CompletionLiveLines v-if="completion" :completion="completion" :ticks="NO_TICKS" />
      <p v-else-if="detail" class="truncate text-xs text-muted-foreground">{{ detail }}</p>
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
