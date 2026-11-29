<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Users } from '@lucide/vue'
import { formatCompactNumber } from '@/i18n/formatters'

export type PublicRatingEntry = {
  key: string
  label: string
  url: string | null
  rating: number
  ratingCount: number | null
  tooltip: string
}

const props = defineProps<{ ratings: PublicRatingEntry[] }>()
const { t } = useI18n()

const entries = computed(() =>
  props.ratings
    .filter((entry) => entry.rating > 0)
    .sort((a, b) => (b.ratingCount ?? 0) - (a.ratingCount ?? 0))
    .map((entry) => ({
      ...entry,
      score: entry.rating.toFixed(1),
      votes: entry.ratingCount ? formatCompactNumber(entry.ratingCount) : null,
    })),
)
</script>

<template>
  <div v-if="entries.length > 0" data-test="public-ratings" class="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
    <span class="inline-flex items-center gap-1 font-medium text-muted-foreground">
      <Users class="size-3.5" aria-hidden="true" />
      {{ t('book.detail.details.publicRatings') }}
    </span>
    <template v-for="(entry, index) in entries" :key="entry.key">
      <span v-if="index > 0" class="text-muted-foreground" aria-hidden="true">·</span>
      <a
        v-if="entry.url"
        :href="entry.url"
        target="_blank"
        rel="noopener noreferrer"
        :title="entry.tooltip"
        data-test="public-rating"
        class="inline-flex items-baseline gap-1 rounded-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span class="text-muted-foreground">{{ entry.label }}</span>
        <span class="font-semibold text-foreground">{{ entry.score }}</span>
        <span v-if="entry.votes" class="text-muted-foreground">({{ entry.votes }})</span>
      </a>
      <span v-else :title="entry.tooltip" data-test="public-rating" class="inline-flex items-baseline gap-1">
        <span class="text-muted-foreground">{{ entry.label }}</span>
        <span class="font-semibold text-foreground">{{ entry.score }}</span>
        <span v-if="entry.votes" class="text-muted-foreground">({{ entry.votes }})</span>
      </span>
    </template>
  </div>
</template>
