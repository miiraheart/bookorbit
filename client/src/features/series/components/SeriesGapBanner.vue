<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertCircle, ListOrdered } from '@lucide/vue'
import type { SeriesGapPosition, SeriesUnitCounts } from '@bookorbit/types'
import { seriesGapTokens } from '../lib/series-unit-label'

const { t } = useI18n()

const props = defineProps<{
  gaps: number[]
  /** Missing chapter or issue numbers, which run on their own number line. */
  chapterGaps?: number[]
  /** The same gaps with their run, from servers with `series-runs`; preferred over `chapterGaps`. */
  chapterGapPositions?: SeriesGapPosition[]
  unitCounts?: SeriesUnitCounts | null
  /** Books in the series with no position; the gaps cannot be trusted while there are any. */
  unnumberedCount?: number
  /** Shows the button that opens the list of those books to number them. */
  canReview?: boolean
}>()

const emit = defineEmits<{ review: [] }>()

const tokens = computed(() => seriesGapTokens(t, props.gaps, props.chapterGaps ?? [], props.unitCounts, props.chapterGapPositions))
const gapsLabel = computed(() => tokens.value.join(', '))
const unnumbered = computed(() => props.unnumberedCount ?? 0)

function handleReview() {
  emit('review')
}
</script>

<template>
  <div v-if="tokens.length > 0 || unnumbered > 0" class="flex flex-col gap-2 rounded-md border border-border bg-muted/50 px-3 py-2">
    <div v-if="tokens.length > 0" class="flex items-start gap-2">
      <AlertCircle :size="16" class="mt-0.5 shrink-0 text-muted-foreground" />
      <p class="text-xs text-muted-foreground">
        <span class="font-medium">{{ t('series.gaps.label') }}</span> {{ gapsLabel }}
      </p>
    </div>
    <div v-if="unnumbered > 0" class="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="series-unnumbered">
      <ListOrdered :size="16" class="shrink-0 text-muted-foreground" />
      <p class="min-w-0 flex-1 text-xs text-muted-foreground">{{ t('series.numbering.unnumbered', { count: unnumbered }) }}</p>
      <button
        v-if="canReview"
        type="button"
        data-testid="series-unnumbered-review"
        class="rounded-md px-2 py-1 text-xs font-medium text-primary transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        @click="handleReview"
      >
        {{ t('series.numbering.review') }}
      </button>
    </div>
  </div>
</template>
