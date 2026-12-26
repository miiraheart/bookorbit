<script setup lang="ts">
import { computed } from 'vue'
import type { BookRequestMediaKind, GoodreadsShelfRow } from '@bookorbit/types'
import { Skeleton } from '@/components/ui/skeleton'
import GoodreadsOwnedItem from './GoodreadsOwnedItem.vue'
import GoodreadsRemoteRow from './GoodreadsRemoteRow.vue'
import type { GoodreadsLibrary } from '../composables/useGoodreadsLibrary'
import type { GoodreadsPage } from '../composables/useGoodreadsPage'

/**
 * The shelf as rows: owned copies as library list rows, the rest with their Goodreads details.
 * With `placeholders`, that many loading rows stand in for them.
 */
const props = defineProps<{ page: GoodreadsPage; library: GoodreadsLibrary; placeholders?: number }>()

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
  <ul v-if="placeholders" class="divide-y divide-border" aria-hidden="true" data-testid="goodreads-list-placeholders">
    <li v-for="n in placeholders" :key="n" class="flex items-center gap-3 p-3">
      <Skeleton class="size-4 shrink-0 rounded-xs" />
      <div class="flex min-w-0 flex-1 items-center gap-3 px-2 py-3">
        <Skeleton class="aspect-[2/3] w-16 shrink-0 rounded-xs" />
        <div class="flex min-w-0 flex-1 flex-col gap-2">
          <Skeleton class="h-4 w-1/2" />
          <Skeleton class="h-3 w-1/3" />
        </div>
      </div>
    </li>
  </ul>
  <ul v-else class="divide-y divide-border">
    <li v-for="row in page.rows" :key="row.key" class="flex items-center gap-3 p-3" data-testid="goodreads-row">
      <GoodreadsOwnedItem
        v-if="library.shownCard(row)"
        class="flex-1"
        variant="list"
        :row="row"
        :cards="library.cardsOf(row)"
        :shown-id="library.shownCard(row)?.id ?? null"
        :selection-mode="selectionMode"
        :selected="page.selectedKeys.has(row.key)"
        @update:shown-id="handleShown(row, $event)"
        @action="library.handleBookAction"
        @select="page.handleToggleRow(row.key)"
        @toggle="page.handleToggleRow(row.key)"
        @copies="library.openOwnedSheet(row)"
      />
      <GoodreadsRemoteRow
        v-else
        :row="row"
        :can-request="page.canRequest"
        :busy="requestBusy"
        :unavailable="page.isUnavailable(row)"
        :selection-mode="selectionMode"
        :selected="page.selectedKeys.has(row.key)"
        :read-date="page.readDate(row)"
        :first-seen="page.firstSeen(row)"
        @open="page.handleOpen(row)"
        :read-along-access="page.readAlongAccess"
        @request="handleRequest(row, $event)"
        @read-along="page.openReadAlong(row)"
        @toggle="page.handleToggleRow(row.key)"
      />
    </li>
  </ul>
</template>
