<script setup lang="ts">
import type { BookRequestMediaKind, DiscoverItem } from '@bookorbit/types'
import DiscoverCard from './DiscoverCard.vue'
import DiscoverScroller from './DiscoverScroller.vue'

/** A standard shelf: one horizontal row of book covers. */
defineProps<{ items: DiscoverItem[]; canRequest: boolean; requestingKey: string | null }>()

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
    <li v-for="item in items" :key="item.key" class="w-30 shrink-0 snap-start" data-testid="discover-item">
      <DiscoverCard :item="item" :can-request="canRequest" :busy="requestingKey !== null" @open="handleOpen(item)" @request="handleRequest(item, $event)" />
    </li>
  </DiscoverScroller>
</template>
