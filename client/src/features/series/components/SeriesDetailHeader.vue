<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Pencil } from '@lucide/vue'
import type { SeriesDetail, SeriesUnitCounts } from '@bookorbit/types'

import SeriesCompletionBar from './SeriesCompletionBar.vue'
import SeriesCoverStack from './SeriesCoverStack.vue'
import SeriesGapBanner from './SeriesGapBanner.vue'
import SeriesOwnershipBar from './SeriesOwnershipBar.vue'
import { seriesUnitCountsLabel } from '../lib/series-unit-label'
import { seriesUnitProgress } from '../lib/series-summary'

const props = defineProps<{
  series: SeriesDetail
  unitCounts: SeriesUnitCounts | null
  coverBookIds: number[]
  canEdit: boolean
  hasBooks: boolean
  loading: boolean
  openingEditor: boolean
}>()
const emit = defineEmits<{ edit: []; review: [] }>()

const { t } = useI18n()
const visibleAuthors = computed(() => props.series.authors.slice(0, 5))
const hiddenAuthorsCount = computed(() => Math.max(0, (props.series.authors.length ?? 0) - visibleAuthors.value.length))
const ownedVolumeCount = computed(() => props.series.ownedVolumeCount ?? props.series.bookCount ?? 0)
const readVolumeCount = computed(() => props.series.readVolumeCount ?? props.series.readCount ?? 0)
const unitProgress = computed(() =>
  seriesUnitProgress({
    ownedVolumeCount: ownedVolumeCount.value,
    readVolumeCount: readVolumeCount.value,
    unitCounts: props.unitCounts,
    chapterReadCount: props.series.chapterReadCount,
  }),
)
const countLabel = computed(() => seriesUnitCountsLabel(t, props.unitCounts) ?? t('series.card.volumeCount', { count: ownedVolumeCount.value }))
const hasGaps = computed(
  () =>
    (props.series.possibleGaps.length ?? 0) > 0 || (props.series.chapterGaps?.length ?? 0) > 0 || (props.series.chapterGapPositions?.length ?? 0) > 0,
)
const unnumberedCount = computed(() => props.series.unnumberedCount ?? 0)
const showsGapBanner = computed(() => hasGaps.value || unnumberedCount.value > 0)

function handleEdit() {
  emit('edit')
}

function handleReview() {
  emit('review')
}
</script>

<template>
  <div class="mb-4 rounded-lg border border-border/70 bg-card/60 p-4">
    <div class="flex flex-col gap-4 md:flex-row md:items-start">
      <div class="mx-auto w-full max-w-[360px] md:mx-0 md:w-[340px] md:shrink-0 lg:w-[360px]">
        <SeriesCoverStack :name="series.name" :book-ids="coverBookIds" />
      </div>

      <div class="min-w-0 flex-1 md:border-l md:border-border/60 md:pl-6">
        <div class="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div class="min-w-0">
            <h1 class="text-xl font-bold text-foreground">{{ series.name }}</h1>
            <div class="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              <span data-testid="series-unit-count">{{ countLabel }}</span>
              <span v-if="visibleAuthors.length > 0">
                {{ t('series.detail.byAuthors', { authors: visibleAuthors.join(', ') }) }}
                <span v-if="hiddenAuthorsCount > 0"> {{ t('series.detail.moreAuthors', { count: hiddenAuthorsCount }) }}</span>
              </span>
            </div>
          </div>

          <button
            v-if="canEdit && hasBooks"
            class="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-input bg-background px-2.5 text-sm transition-colors hover:bg-muted disabled:opacity-40 sm:px-3 md:w-auto"
            :disabled="openingEditor || loading"
            @click="handleEdit"
          >
            <Pencil :size="14" />
            {{ openingEditor ? t('series.detail.preparingEditor') : t('series.detail.editMetadata') }}
          </button>
        </div>

        <div class="mt-3 grid max-w-md gap-3 sm:grid-cols-2">
          <SeriesCompletionBar :read-count="unitProgress.readTotal" :total-count="unitProgress.ownedTotal" />
          <SeriesOwnershipBar
            v-if="series.expectedBookCount !== null && !unitProgress.chapterLadder"
            :owned-count="ownedVolumeCount"
            :expected-count="series.expectedBookCount"
          />
        </div>
        <SeriesGapBanner
          v-if="showsGapBanner"
          :gaps="series.possibleGaps"
          :chapter-gaps="series.chapterGaps"
          :chapter-gap-positions="series.chapterGapPositions"
          :unit-counts="unitCounts"
          :unnumbered-count="unnumberedCount"
          :can-review="canEdit"
          class="mt-3"
          @review="handleReview"
        />

        <slot />
      </div>
    </div>
  </div>
</template>
