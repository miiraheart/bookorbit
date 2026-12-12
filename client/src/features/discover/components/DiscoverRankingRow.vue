<script setup lang="ts">
import type { BookRequestMediaKind, DiscoverItem, DiscoverShelfData } from '@bookorbit/types'
import DiscoverCard from './DiscoverCard.vue'
import DiscoverMovement from './DiscoverMovement.vue'
import DiscoverScroller from './DiscoverScroller.vue'

/** A top 10: each book beside its big place numeral, with its movement since the earlier ranking. */
defineProps<{ shelf: DiscoverShelfData; canRequest: boolean; requestingKey: string | null }>()

const emit = defineEmits<{ open: [item: DiscoverItem]; request: [item: DiscoverItem, kind: BookRequestMediaKind] }>()

function handleOpen(item: DiscoverItem) {
  emit('open', item)
}

function handleRequest(item: DiscoverItem, kind: BookRequestMediaKind) {
  emit('request', item, kind)
}
</script>

<template>
  <DiscoverScroller>
    <li v-for="item in shelf.items" :key="item.key" class="flex shrink-0 snap-start items-end" data-testid="discover-ranked-item">
      <span
        class="-me-2 select-none text-[5rem] leading-[0.8] font-black tracking-tighter text-muted-foreground opacity-35 tabular-nums sm:text-[6.5rem]"
        aria-hidden="true"
        data-testid="discover-rank"
        >{{ item.rank }}</span
      >
      <div class="relative w-28 sm:w-32">
        <DiscoverCard
          :item="item"
          :can-request="canRequest"
          :busy="requestingKey !== null"
          hide-rank
          @open="handleOpen(item)"
          @request="handleRequest(item, $event)"
        />
        <div class="absolute top-1.5 left-1.5 z-10">
          <DiscoverMovement :movement="item.movement" :compared-with="shelf.comparedWith" />
        </div>
      </div>
    </li>
  </DiscoverScroller>
</template>
