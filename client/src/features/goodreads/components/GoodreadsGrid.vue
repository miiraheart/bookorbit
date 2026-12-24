<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import type { BookRequestMediaKind, GoodreadsShelfRow } from '@bookorbit/types'
import { useDisplaySettings } from '@/composables/useDisplaySettings'
import BookCoverSkeleton from '@/features/book/components/BookCoverSkeleton.vue'
import { COVER_ASPECT_RATIO_KEY, DEFAULT_COVER_ASPECT_RATIO } from '@/features/book/lib/cover-aspect-ratio'
import { gridLabelAreaHeight } from '@/features/book/lib/grid-label-area'
import GoodreadsOwnedItem from './GoodreadsOwnedItem.vue'
import GoodreadsRemoteCard from './GoodreadsRemoteCard.vue'
import type { GoodreadsLibrary } from '../composables/useGoodreadsLibrary'
import type { GoodreadsPage } from '../composables/useGoodreadsPage'

/**
 * The shelf as cover cards, sized by the same cover size and gap settings as a library grid.
 * With `placeholders`, that many loading covers stand in for the rows, in the same grid.
 */
const props = defineProps<{ page: GoodreadsPage; library: GoodreadsLibrary; placeholders?: number }>()

const { portraitCoverSize, portraitGridGap, cardInfoMode, gridCardSecondaryLabel } = useDisplaySettings()
const coverAspectRatio = inject(COVER_ASPECT_RATIO_KEY, ref(DEFAULT_COVER_ASPECT_RATIO))
const gridStyle = computed(() => ({
  gap: `${portraitGridGap.value}px`,
  gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${portraitCoverSize.value}px), 1fr))`,
  '--book-grid-label-height': `${gridLabelAreaHeight(cardInfoMode.value, gridCardSecondaryLabel.value)}px`,
}))
const showLabel = computed(() => cardInfoMode.value === 'below-cover')
const selectionMode = computed(() => props.page.selectedKeys.size > 0)
const requestBusy = computed(() => props.page.requestingKey !== null || props.page.bulkBusy)

function handleShown(row: GoodreadsShelfRow, bookId: number) {
  props.library.setShown(row.key, bookId)
}

function handleRequest(row: GoodreadsShelfRow, kind: BookRequestMediaKind) {
  void props.page.handleRequest(row, kind)
}
</script>

<template>
  <ul v-if="placeholders" class="grid w-full items-start p-3" :style="gridStyle" aria-hidden="true" data-testid="goodreads-grid-placeholders">
    <li v-for="n in placeholders" :key="n" class="min-w-0">
      <BookCoverSkeleton :cover-aspect-ratio="coverAspectRatio" />
    </li>
  </ul>
  <ul v-else class="grid w-full items-start p-3" :style="gridStyle" data-testid="goodreads-grid">
    <li v-for="row in page.rows" :key="row.key" class="relative flex min-w-0 flex-col gap-1.5" data-testid="goodreads-card">
      <GoodreadsOwnedItem
        v-if="library.shownCard(row)"
        variant="grid"
        :row="row"
        :cards="library.cardsOf(row)"
        :shown-id="library.shownCard(row)?.id ?? null"
        :show-label="showLabel"
        :selection-mode="selectionMode"
        :selected="page.selectedKeys.has(row.key)"
        @update:shown-id="handleShown(row, $event)"
        @action="library.handleBookAction"
        @update:book="library.handleTableBookUpdate"
        @select="page.handleToggleRow(row.key)"
        @toggle="page.handleToggleRow(row.key)"
        @copies="library.openOwnedSheet(row)"
      />
      <GoodreadsRemoteCard
        v-else
        :row="row"
        :can-request="page.canRequest"
        :busy="requestBusy"
        :unavailable="page.isUnavailable(row)"
        :show-label="showLabel"
        :selection-mode="selectionMode"
        :selected="page.selectedKeys.has(row.key)"
        @open="page.handleOpen(row)"
        :read-along-access="page.readAlongAccess"
        @request="handleRequest(row, $event)"
        @read-along="page.openReadAlong(row)"
        @toggle="page.handleToggleRow(row.key)"
      />
    </li>
  </ul>
</template>
