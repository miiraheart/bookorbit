<script setup lang="ts">
import { watch, computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useRecommendations, type OutsideBook } from '@/features/book/composables/useRecommendations'
import BookCarousel from '@/features/book/components/detail/BookCarousel.vue'

/**
 * "More like this": library books like this one. For a library book its own neighbours; for a book outside the
 * library (Goodreads, Discover) the library books nearest its title, authors and genres. Used by the quick view,
 * the Goodreads book page and the Discover sheet; the book page shows the same list in its Similar tab.
 */
const props = withDefaults(
  defineProps<{
    bookId?: number | null
    outside?: OutsideBook | null
    excludeBookIds?: number[]
  }>(),
  {
    bookId: null,
    outside: null,
    excludeBookIds: () => [],
  },
)

const { t } = useI18n()
const { recommendations, loading, fetch, fetchOutside, clear } = useRecommendations()

const source = computed(() => {
  if (props.bookId !== null) return { kind: 'library' as const, key: `book:${props.bookId}`, bookId: props.bookId }
  if (props.outside) return { kind: 'outside' as const, key: JSON.stringify(props.outside), book: props.outside }
  return null
})

watch(
  () => source.value?.key ?? null,
  () => {
    const current = source.value
    if (!current) return clear()
    if (current.kind === 'library') void fetch(current.bookId)
    else void fetchOutside(current.book)
  },
  { immediate: true },
)

const filteredRecommendations = computed(() => {
  const excluded = new Set([...props.excludeBookIds, ...(props.bookId !== null ? [props.bookId] : [])])
  return recommendations.value.filter((r) => !excluded.has(r.id))
})
</script>

<template>
  <div v-if="loading || filteredRecommendations.length > 0" class="border-t border-border pt-4" data-testid="recommended-books-row">
    <BookCarousel :books="filteredRecommendations" :loading="loading">
      <template #header>
        <p class="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">{{ t('book.detail.recommended.moreLikeThis') }}</p>
      </template>
    </BookCarousel>
  </div>
</template>
