<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, CircleAlert, Loader2 } from '@lucide/vue'
import type { BookCompletion } from '@bookorbit/types'
import { BULK_REQUEST_MESSAGE_ROOT } from '../i18n'
import { reasonCode } from '../lib/completion'
import { halfLine, stepLine, type LiveLine } from '../lib/live'
import AiBadge from '@/features/activity/components/AiBadge.vue'
import { completionAiUse } from '@/features/jobs/lib/job-ai'

/** Where one book's "complete" stands right now: each half, then linking, pairing and the read-along. */
const props = defineProps<{ completion: BookCompletion; ticks: Record<number, { status: string; progressPercent: number }> }>()
const { t, te } = useI18n()

function lineText(line: LiveLine): string {
  if (line.key.startsWith('status.')) return t(`bookRequests.${line.key}`)
  const params = { ...line.params, step: line.params?.step ? t(`${BULK_REQUEST_MESSAGE_ROOT}.live.steps.${String(line.params.step)}`) : undefined }
  return t(`${BULK_REQUEST_MESSAGE_ROOT}.live.${line.key}`, params)
}

const halves = computed(() =>
  (['ebook', 'audiobook'] as const).flatMap((kind) => {
    const half = props.completion[kind]
    const line = halfLine(half, half.requestId !== null ? props.ticks[half.requestId] : undefined)
    return line ? [{ kind, line }] : []
  }),
)
const step = computed(() => stepLine(props.completion))
const stepAi = computed(() => (step.value?.key === 'building' ? completionAiUse(props.completion) : null))
const stopped = computed(() => props.completion.state === 'attention' || props.completion.state === 'failed')
const reasonText = computed(() => {
  const code = reasonCode(props.completion.reason)
  if (!code) return null
  const key = `${BULK_REQUEST_MESSAGE_ROOT}.completions.reasons.${code}`
  return te(key) ? t(key) : code
})
</script>

<template>
  <div class="space-y-1" data-testid="completion-live">
    <div v-for="entry in halves" :key="entry.kind" class="space-y-0.5" data-testid="completion-live-half">
      <p class="flex flex-wrap items-center gap-x-1.5 text-xs">
        <Check v-if="entry.line.key === 'filed'" class="size-3.5 shrink-0 text-success" aria-hidden="true" />
        <Loader2 v-else class="size-3.5 shrink-0 text-muted-foreground motion-safe:animate-spin" aria-hidden="true" />
        <span class="text-muted-foreground">{{ t(`${BULK_REQUEST_MESSAGE_ROOT}.mediaKind.${entry.kind}`) }}:</span>
        <span class="text-foreground">{{ lineText(entry.line) }}</span>
      </p>
      <div v-if="entry.line.percent !== null" class="ml-5 h-1 overflow-hidden rounded-full bg-muted" role="progressbar" :aria-valuenow="entry.line.percent" aria-valuemin="0" aria-valuemax="100">
        <div class="h-full rounded-full bg-primary transition-[width] duration-500" :style="{ width: `${entry.line.percent}%` }" />
      </div>
    </div>
    <div v-if="step" class="space-y-0.5" data-testid="completion-live-step">
      <p class="flex items-center gap-1.5 text-xs">
        <Check v-if="step.key === 'ready'" class="size-3.5 shrink-0 text-success" aria-hidden="true" />
        <Loader2 v-else class="size-3.5 shrink-0 text-muted-foreground motion-safe:animate-spin" aria-hidden="true" />
        <span class="text-foreground">{{ lineText(step) }}</span>
        <AiBadge v-if="stepAi" :use="stepAi" />
      </p>
      <div v-if="step.percent !== null && step.key !== 'ready'" class="ml-5 h-1 overflow-hidden rounded-full bg-muted" role="progressbar" :aria-valuenow="step.percent" aria-valuemin="0" aria-valuemax="100">
        <div class="h-full rounded-full bg-primary transition-[width] duration-500" :style="{ width: `${step.percent}%` }" />
      </div>
    </div>
    <p v-if="stopped" class="flex items-start gap-1.5 text-xs text-destructive" data-testid="completion-live-stopped">
      <CircleAlert class="mt-px size-3.5 shrink-0" aria-hidden="true" />
      <span>{{ reasonText ?? t(`${BULK_REQUEST_MESSAGE_ROOT}.live.stopped`) }}</span>
    </p>
  </div>
</template>
