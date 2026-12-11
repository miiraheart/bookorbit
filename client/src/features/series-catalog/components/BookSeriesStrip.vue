<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check } from '@lucide/vue'
import type { BookSeriesStrip } from '@bookorbit/types'
import { fetchBookSeriesStrip } from '../api/seriesCatalog.api'
import { SERIES_CATALOG_MESSAGE_ROOT, installSeriesCatalogMessages } from '../i18n'

installSeriesCatalogMessages()

/** On a book's page: where it sits in its series, the volume tiles, and what comes next. */
const props = defineProps<{ bookId: number }>()
const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}
const strip = ref<BookSeriesStrip | null>(null)

watch(
  () => props.bookId,
  async (bookId) => {
    try {
      strip.value = await fetchBookSeriesStrip(bookId)
    } catch {
      strip.value = null
    }
  },
  { immediate: true },
)
</script>

<template>
  <section v-if="strip && strip.tiles.length > 1" class="space-y-2 rounded-xl border border-border bg-card px-4 py-3 text-sm" data-testid="book-series-strip">
    <p class="flex flex-wrap items-baseline gap-x-2">
      <RouterLink :to="{ name: 'series-detail', params: { seriesId: strip.seriesId } }" class="font-semibold hover:underline">{{ strip.name }}</RouterLink>
      <span v-if="strip.position" class="text-muted-foreground">{{ st('strip.of', { position: strip.position, total: strip.total }) }}</span>
    </p>
    <ol class="flex flex-wrap gap-1">
      <li
        v-for="tile in strip.tiles"
        :key="tile.volumeId"
        class="flex h-7 min-w-7 items-center justify-center rounded-md border px-1.5 text-xs tabular-nums"
        :class="[
          tile.current ? 'border-primary bg-primary text-primary-foreground' : tile.owned ? 'border-border bg-muted' : 'border-dashed border-border text-muted-foreground',
        ]"
        :title="tile.title"
      >
        <Check v-if="tile.read === 'read' && !tile.current" class="me-0.5 size-3 text-success" aria-hidden="true" />{{ tile.label ?? '·' }}
      </li>
    </ol>
    <p v-if="strip.next" class="flex flex-wrap items-center gap-2 text-xs">
      <span>{{ strip.next.label ? st('strip.next', { label: strip.next.label, title: strip.next.title }) : st('strip.nextNoLabel', { title: strip.next.title }) }}</span>
      <span v-if="strip.nextState" class="text-muted-foreground">· {{ st(`state.${strip.nextState}`, { date: strip.next.releaseDate ?? '', name: '' }) }}</span>
      <RouterLink :to="{ name: 'series-detail', params: { seriesId: strip.seriesId } }" class="ms-auto font-medium text-primary hover:underline">
        {{ strip.nextState === 'out' ? st('strip.get') : st('strip.open') }}
      </RouterLink>
    </p>
  </section>
</template>
