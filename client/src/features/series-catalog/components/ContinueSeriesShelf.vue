<script setup lang="ts">
import { computed, onMounted, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, ListOrdered, ListPlus } from '@lucide/vue'
import type { MySeriesRow } from '@bookorbit/types'
import { useCoverVersions } from '@/features/book/composables/useCoverVersions'
import { useNextUp } from '@/features/next-up/composables/useNextUp'
import { fetchMySeries } from '../api/seriesCatalog.api'
import { SERIES_CATALOG_MESSAGE_ROOT, installSeriesCatalogMessages } from '../i18n'
import SeriesCover from './SeriesCover.vue'

installSeriesCatalogMessages()

/**
 * "Continue your series" on the dashboard: the next book of each series that is up next, the ones
 * on the shelf first, then the ones to get. Replaces the owned-only "Up Next in Series" shelf.
 */
const props = withDefaults(defineProps<{ title: string; limit?: number }>(), { limit: 20 })
const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}
const { coverUrl } = useCoverVersions()
const nextUp = useNextUp()
const rows = shallowRef<MySeriesRow[]>([])

const shown = computed(() =>
  [...rows.value.filter((row) => row.bucket === 'upNextOwned'), ...rows.value.filter((row) => row.bucket === 'upNextMissing')].slice(0, props.limit),
)

function cover(row: MySeriesRow): string | null {
  if (row.next?.coverBookId) return coverUrl(row.next.coverBookId)
  return row.next?.coverUrl ?? (row.coverBookId ? coverUrl(row.coverBookId) : row.coverUrl)
}

function handleUpNext(bookId: number) {
  if (!nextUp.isQueued(bookId)) void nextUp.add({ bookIds: [bookId] }, 'end')
}

onMounted(async () => {
  void nextUp.ensureLoaded()
  try {
    rows.value = (await fetchMySeries()).rows
  } catch {
    rows.value = []
  }
})
</script>

<template>
  <section class="space-y-3" data-testid="continue-series-shelf">
    <header class="flex items-center gap-2">
      <ListOrdered class="size-5 text-primary" aria-hidden="true" />
      <RouterLink :to="{ name: 'my-series' }" class="text-lg font-semibold hover:underline">{{ title }}</RouterLink>
    </header>
    <p v-if="shown.length === 0" class="text-sm text-muted-foreground">{{ st('continueShelf.empty') }}</p>
    <ul v-else class="flex gap-4 overflow-x-auto pb-2">
      <li v-for="row in shown" :key="row.seriesId" class="w-28 shrink-0 space-y-1" data-testid="continue-series-item">
        <RouterLink
          :to="row.next?.bookId ? { name: 'book-detail', params: { bookId: row.next.bookId } } : { name: 'series-detail', params: { seriesId: row.seriesId } }"
          class="block aspect-[2/3] overflow-hidden rounded-sm bg-muted"
          :class="row.bucket === 'upNextMissing' ? 'opacity-70 grayscale' : ''"
        >
          <SeriesCover :src="cover(row)" />
        </RouterLink>
        <p class="truncate text-xs font-medium" :title="row.next?.title">{{ row.next?.label ? `#${row.next.label} ` : '' }}{{ row.next?.title }}</p>
        <RouterLink :to="{ name: 'series-detail', params: { seriesId: row.seriesId } }" class="block truncate text-[11px] text-muted-foreground hover:underline">{{ row.name }}</RouterLink>
        <p v-if="row.bucket === 'upNextMissing'" class="text-[10px] text-warning">{{ st('continueShelf.notOwned') }}</p>
        <button
          v-else-if="row.next?.bookId"
          type="button"
          class="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-70"
          :disabled="nextUp.isQueued(row.next.bookId)"
          data-testid="continue-series-up-next"
          @click="handleUpNext(row.next.bookId)"
        >
          <component :is="nextUp.isQueued(row.next.bookId) ? Check : ListPlus" class="size-3.5" aria-hidden="true" />
          {{ nextUp.isQueued(row.next.bookId) ? st('continueShelf.inUpNext') : st('continueShelf.addToUpNext') }}
        </button>
      </li>
    </ul>
  </section>
</template>
