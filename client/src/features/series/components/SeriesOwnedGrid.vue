<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { BookCard, SeriesUnitClass, SeriesUnitCounts } from '@bookorbit/types'

import { formatNumber } from '@/i18n/formatters'
import LibraryMenuButton from '@/components/browse-header/LibraryMenuButton.vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import { useDisplaySettings } from '@/composables/useDisplaySettings'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import VirtualBookGrid from '@/features/book/components/VirtualBookGrid.vue'
import SingleSortControl from '@/features/book/components/sort-filter/SingleSortControl.vue'
import BulkRequestDock from '@/features/bulk-request/components/BulkRequestDock.vue'
import BulkSelectToggle from '@/features/bulk-request/components/BulkSelectToggle.vue'
import { useBulkSelection } from '@/features/bulk-request/composables/useBulkSelection'
import { libraryBookPayload } from '@/features/bulk-request/lib/payload'
import type { useLibraries } from '@/features/library/composables/useLibraries'
import SeriesUnitTabs from './SeriesUnitTabs.vue'
import { groupSeriesBooksByMedia } from '../composables/useSeriesBookMediaGroups'
import type { SeriesBookAction, SeriesBookSort, SortDirection } from '../types/series'

const props = defineProps<{
  books: BookCard[]
  total: number
  loading: boolean
  hasMore: boolean
  sort: SeriesBookSort
  order: SortDirection
  libraryId: number | null
  libraries: ReturnType<typeof useLibraries>['libraries']['value']
  unit: SeriesUnitClass | null
  unitCounts: SeriesUnitCounts | null
  hasUnitTabs: boolean
}>()
const emit = defineEmits<{
  'sort-change': [field: SeriesBookSort, dir: SortDirection]
  'library-change': [libraryId: number | null]
  'unit-change': [unit: SeriesUnitClass | null]
  action: [book: BookCard, action: SeriesBookAction]
  'update:book': [book: BookCard]
}>()

const GROUP_BY_MEDIA_STORAGE_KEY = 'bookorbit:series-detail:group-by-media'

const { t } = useI18n()
const { portraitCoverSize, gridGap } = useDisplaySettings()
const coverSize = computed(() => Math.max(125, portraitCoverSize.value - 20))
const sentinel = ref<HTMLElement | null>(null)

const bulkSelection = useBulkSelection()
const bulkPageItems = computed(() => props.books.map(libraryBookPayload))
const { hasPermission: hasBulkPermission } = usePermissions()
const canBulkRequest = computed(() => hasBulkPermission('book_request_access'))

function isBulkSelected(bookId: number): boolean {
  return bulkSelection.isSelected(`book-${bookId}`)
}

function handleBulkSelect(bookId: number) {
  const card = props.books.find((entry) => entry.id === bookId)
  if (card) bulkSelection.toggle(libraryBookPayload(card))
}

function loadGroupByMediaPreference(): boolean {
  try {
    const stored = localStorage.getItem(GROUP_BY_MEDIA_STORAGE_KEY)
    if (stored === 'true') return true
    if (stored === 'false') return false
  } catch {
    return true
  }

  return true
}

function saveGroupByMediaPreference(value: boolean) {
  try {
    localStorage.setItem(GROUP_BY_MEDIA_STORAGE_KEY, String(value))
  } catch {
    return
  }
}

const groupByMedia = ref(loadGroupByMediaPreference())
const booksToolbarJustify = computed(() => (groupByMedia.value && !props.hasUnitTabs ? 'md:justify-end' : 'md:justify-between'))
const nonEmptyMediaGroups = computed(() => groupSeriesBooksByMedia(props.books).filter((group) => group.books.length > 0))

function handleGroupByMediaUpdate(value: boolean) {
  groupByMedia.value = value
  saveGroupByMediaPreference(value)
}

function handleBookAction(book: BookCard, action: SeriesBookAction) {
  emit('action', book, action)
}

function handleBookUpdate(book: BookCard) {
  emit('update:book', book)
}

const BOOK_SORT_FIELDS: SeriesBookSort[] = ['seriesIndex', 'title', 'addedAt']

const bookSortLabels = computed<Record<SeriesBookSort, string>>(() => ({
  seriesIndex: t('series.detail.sort.seriesOrder'),
  title: t('series.detail.sort.title'),
  addedAt: t('series.detail.sort.recentlyAdded'),
}))

function handleLibraryChange(value: number | null) {
  emit('library-change', value)
}

function handleBookSort(field: SeriesBookSort, dir: SortDirection) {
  emit('sort-change', field, dir)
}

function handleUnitSelect(value: SeriesUnitClass | null) {
  emit('unit-change', value)
}

defineExpose({ sentinel })
</script>

<template>
  <section class="rounded-lg border border-border/70 bg-card/60 p-3">
    <div class="sticky top-0 z-20 -mx-3 mb-3 border-b border-border/60 bg-card/92 px-3 pb-3 pt-1 backdrop-blur supports-backdrop-filter:bg-card/78">
      <div class="flex flex-col gap-2 md:flex-row md:items-center" :class="booksToolbarJustify">
        <div v-if="!groupByMedia || hasUnitTabs" class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <h2 v-if="!groupByMedia" data-testid="series-books-section-heading" class="text-sm font-semibold text-foreground">
            {{ t('series.detail.booksHeading') }}
          </h2>
          <SeriesUnitTabs v-if="hasUnitTabs && unitCounts" :unit="unit" :counts="unitCounts" @select="handleUnitSelect" />
        </div>
        <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div class="flex flex-wrap items-center gap-1">
            <SingleSortControl
              :field="sort"
              :dir="order"
              :fields="BOOK_SORT_FIELDS"
              :labels="bookSortLabels"
              default-field="seriesIndex"
              default-dir="asc"
              @change="handleBookSort"
            />
            <LibraryMenuButton
              :library-id="libraryId"
              :libraries="libraries"
              :all-label="t('series.detail.allLibraries')"
              @update:library-id="handleLibraryChange"
            />
            <BulkSelectToggle
              v-if="canBulkRequest && books.length > 0"
              :selecting="bulkSelection.selecting.value"
              @start="bulkSelection.start"
              @stop="bulkSelection.stop"
            />
          </div>

          <div class="flex h-8 w-full items-center justify-between gap-2 rounded-md border border-input px-2.5 text-sm sm:w-auto">
            <span class="whitespace-nowrap text-muted-foreground">{{ t('series.detail.groupByMedia') }}</span>
            <ToggleSwitch
              :model-value="groupByMedia"
              :aria-label="t('series.detail.groupByMedia')"
              data-testid="series-group-by-media-toggle"
              @update:model-value="handleGroupByMediaUpdate"
            />
          </div>
        </div>
      </div>
    </div>

    <div v-if="!loading && books.length === 0" class="flex flex-col items-center justify-center gap-2 py-16 text-center">
      <p class="text-sm font-medium text-foreground">{{ t('series.detail.noBooksFound') }}</p>
      <p class="text-xs text-muted-foreground">{{ t('series.detail.trySelectingLibrary') }}</p>
    </div>

    <template v-if="books.length > 0">
      <div v-if="groupByMedia" class="space-y-7">
        <section v-for="group in nonEmptyMediaGroups" :key="group.key" class="space-y-3" :data-testid="`series-media-group-${group.key}`">
          <div class="flex items-center justify-between border-b border-border/60 pb-2">
            <h3 class="text-sm font-semibold text-foreground">{{ group.label }}</h3>
            <span class="text-xs text-muted-foreground">{{ formatNumber(group.books.length) }}</span>
          </div>
          <VirtualBookGrid
            :books="group.books"
            :cover-size="coverSize"
            :grid-gap="gridGap"
            :virtualized="false"
            :media-kind="group.mediaKind"
            :selection-mode="bulkSelection.selecting.value"
            :is-selected="isBulkSelected"
            @select="handleBulkSelect"
            @action="handleBookAction"
            @update:book="handleBookUpdate"
          />
        </section>
      </div>

      <VirtualBookGrid
        v-else
        :books="books"
        :cover-size="coverSize"
        :grid-gap="gridGap"
        :virtualized="false"
        :selection-mode="bulkSelection.selecting.value"
        :is-selected="isBulkSelected"
        @select="handleBulkSelect"
        @action="handleBookAction"
        @update:book="handleBookUpdate"
      />
    </template>
    <BulkRequestDock v-if="canBulkRequest" :selection="bulkSelection" :page-items="bulkPageItems" />

    <div ref="sentinel" data-testid="series-books-sentinel" class="mt-4 flex h-8 items-center justify-center">
      <span v-if="loading" class="text-xs text-muted-foreground">{{ t('common.loading') }}</span>
      <span v-else-if="!hasMore && books.length > 0" class="text-xs text-muted-foreground">
        {{ t('series.detail.allBooksLoaded', { count: formatNumber(total) }) }}
      </span>
    </div>
  </section>
</template>
