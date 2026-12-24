<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useSafeHtml } from '@/features/book/composables/useSafeHtml'
import type { SeriesLeadBook } from '../composables/useSeriesLeadBook'
import { seriesPositionToken, titleContainsPositionToken } from '../lib/series-unit-label'

const props = defineProps<{ book: SeriesLeadBook | null; loadId: number; loading: boolean; error: string | null }>()

const { t } = useI18n()
const descriptionExpanded = ref(false)
const genresExpanded = ref(false)
const safeDescription = useSafeHtml(() => props.book?.description)
const displayedGenres = computed(() => {
  const genres = props.book?.genres ?? []
  if (genresExpanded.value || genres.length <= 8) return genres
  return genres.slice(0, 8)
})
const hiddenGenres = computed(() => {
  const totalGenres = props.book?.genres.length ?? 0
  return Math.max(0, totalGenres - displayedGenres.value.length)
})
const metaItems = computed(() => {
  if (!props.book) return []
  const items: string[] = []
  if (props.book.publishedYear != null) items.push(String(props.book.publishedYear))
  if (props.book.language) items.push(props.book.language.toUpperCase())
  if (props.book.rating != null) items.push(`${props.book.rating.toFixed(1)}★`)
  return items
})
const positionLabel = computed(() => {
  const lead = props.book
  if (lead?.seriesIndex == null) return null
  const token = seriesPositionToken(t, lead.seriesIndex, lead.seriesUnit, lead.seriesVolumeIndex)
  return lead.seriesUnit && lead.title && titleContainsPositionToken(lead.title, token) ? null : token
})

function toggleGenres() {
  genresExpanded.value = !genresExpanded.value
}

function toggleDescription() {
  descriptionExpanded.value = !descriptionExpanded.value
}

watch(
  () => props.loadId,
  () => {
    descriptionExpanded.value = false
    genresExpanded.value = false
  },
)
</script>

<template>
  <div class="mt-4 border-t border-border/60 pt-4">
    <div class="mb-2">
      <p class="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">{{ t('series.detail.firstInSeries') }}</p>
      <p v-if="book" class="mt-1 text-base font-semibold leading-tight text-foreground">
        {{ book.title ?? t('series.detail.untitled') }}
        <span v-if="positionLabel" class="text-muted-foreground">{{ positionLabel }}</span>
      </p>
      <p v-if="metaItems.length > 0" class="mt-1 text-[11px] text-muted-foreground">
        {{ metaItems.join(' • ') }}
      </p>
    </div>

    <div v-if="loading && !book" class="text-sm text-muted-foreground">{{ t('series.detail.loadingFirstBook') }}</div>
    <div v-else-if="error" class="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
      {{ error }}
    </div>
    <div v-else-if="book" class="space-y-3">
      <div v-if="book.genres.length" class="flex flex-wrap items-center gap-1.5">
        <span
          v-for="(genre, index) in displayedGenres"
          :key="`${genre}-${index}`"
          class="rounded-full border border-primary/40 px-2.5 py-0.5 text-xs text-primary"
        >
          {{ genre }}
        </span>
        <button
          v-if="hiddenGenres > 0"
          type="button"
          class="whitespace-nowrap text-xs font-medium text-foreground transition-colors hover:text-foreground"
          @click="toggleGenres"
        >
          {{ genresExpanded ? t('series.detail.showLess') : t('series.detail.moreGenres', { count: hiddenGenres }) }}
        </button>
      </div>

      <div>
        <p class="mb-2 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">{{ t('series.detail.synopsis') }}</p>
        <div v-if="book.description">
          <div
            class="description-content text-sm leading-relaxed text-foreground"
            :class="descriptionExpanded ? '' : 'line-clamp-3'"
            v-html="safeDescription"
          />
          <button type="button" class="mt-2 text-xs text-muted-foreground transition-colors hover:text-foreground" @click="toggleDescription">
            {{ descriptionExpanded ? t('series.detail.showLess') : t('series.detail.showMore') }}
          </button>
        </div>
        <p v-else class="text-sm italic text-muted-foreground">{{ t('series.detail.noDescription') }}</p>
      </div>
      <p v-if="loading" class="text-xs text-muted-foreground">{{ t('series.detail.updatingPreview') }}</p>
    </div>
    <div v-else class="text-sm text-muted-foreground">{{ t('series.detail.noBooksToPreview') }}</div>
  </div>
</template>
