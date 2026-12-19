<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { BookRequestMediaKind, DiscoverItem, DiscoverPeriod, DiscoverShelfData } from '@bookorbit/types'
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import { canRequestItem } from '../lib/discoverItem'
import { basisText } from '../lib/discoverLabels'
import GoodreadsRemoteMenu from '@/features/goodreads/components/GoodreadsRemoteMenu.vue'
import DiscoverHideMenuItems from './DiscoverHideMenuItems.vue'
import DiscoverMovement from './DiscoverMovement.vue'

/**
 * A chart as a compact numbered list, two columns on a wide screen, with a switch between its week, month and
 * year. Each row opens the book sheet and has the same menu as a card: requests, hide, the book on Goodreads.
 */
const props = defineProps<{ shelf: DiscoverShelfData; canRequest: boolean; requestingKey: string | null }>()
const emit = defineEmits<{ open: [item: DiscoverItem]; request: [item: DiscoverItem, kind: BookRequestMediaKind] }>()

const { t } = useI18n()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}

const period = ref<DiscoverPeriod>('week')
const column = computed(() => props.shelf.columns.find((entry) => entry.period === period.value) ?? props.shelf.columns[0])
const periods = computed(() => props.shelf.columns.filter((entry) => entry.items.length > 0).map((entry) => entry.period))
const note = computed(() => (column.value ? basisText(dt, column.value.basis) : null))

function handlePeriod(next: DiscoverPeriod) {
  period.value = next
}

function handleOpen(item: DiscoverItem) {
  emit('open', item)
}
</script>

<template>
  <div class="flex flex-col gap-3 rounded-xl border border-border bg-card p-3 sm:p-4" data-testid="discover-compact">
    <div class="flex flex-wrap items-center gap-2">
      <div class="flex gap-1 rounded-full border p-0.5" role="group">
        <button
          v-for="entry in periods"
          :key="entry"
          type="button"
          class="h-7 rounded-full px-3 text-xs font-medium transition-colors"
          :class="entry === period ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'"
          :aria-pressed="entry === period"
          :data-testid="`discover-compact-${entry}`"
          @click="handlePeriod(entry)"
        >
          {{ dt(`periods.${entry}`) }}
        </button>
      </div>
      <p v-if="note" class="text-[11px] text-muted-foreground">{{ note }}</p>
    </div>
    <ol v-if="column" class="grid gap-x-6 gap-y-1 sm:grid-flow-col sm:grid-cols-2 sm:grid-rows-5">
      <li v-for="item in column.items" :key="item.key" class="flex items-center gap-1">
        <button
          type="button"
          class="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          data-testid="discover-compact-item"
          @click="handleOpen(item)"
        >
          <span class="w-6 shrink-0 text-right text-lg font-bold text-muted-foreground tabular-nums">{{ item.rank }}</span>
          <div class="relative aspect-[2/3] w-9 shrink-0 overflow-hidden rounded-sm">
            <BookCoverArtwork
              :src="item.coverUrl"
              :has-cover="item.coverUrl !== null"
              :title="item.title"
              :authors="item.authors"
              :seed="item.key"
              frame-aspect-ratio="2/3"
            />
          </div>
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="truncate text-sm font-medium">{{ item.title }}</span>
            <span class="truncate text-xs text-muted-foreground">{{ item.authors.join(', ') }}</span>
          </span>
          <DiscoverMovement :movement="item.movement" :compared-with="column.comparedWith" />
        </button>
        <GoodreadsRemoteMenu
          variant="row"
          plain
          :row="item"
          :can-request="canRequest && item.bookIds.length === 0 && canRequestItem(item)"
          :busy="requestingKey !== null"
          @request="emit('request', item, $event)"
          @info="handleOpen(item)"
        >
          <DiscoverHideMenuItems :item="item" />
        </GoodreadsRemoteMenu>
      </li>
    </ol>
  </div>
</template>
