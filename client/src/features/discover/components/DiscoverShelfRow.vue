<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { BookRequestMediaKind, DiscoverItem, DiscoverLanguageFilter, DiscoverRow } from '@bookorbit/types'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import DiscoverCard from './DiscoverCard.vue'

/** One horizontal Discover row; says why it is empty instead of leaving a gap. */
const props = defineProps<{
  row: DiscoverRow
  lang: DiscoverLanguageFilter
  canRequest: boolean
  requestingKey: string | null
}>()

const emit = defineEmits<{ open: [item: DiscoverItem]; request: [item: DiscoverItem, kind: BookRequestMediaKind] }>()

const { t } = useI18n()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}

const emptyText = computed(() => {
  if (props.row.available) return dt('rowEmpty')
  return props.row.kind === 'trending' && props.lang === 'fr' ? dt('frenchTrendingUnavailable') : dt('rowUnavailable')
})

function handleOpen(item: DiscoverItem) {
  emit('open', item)
}

function handleRequest(item: DiscoverItem, kind: BookRequestMediaKind) {
  emit('request', item, kind)
}
</script>

<template>
  <section :data-testid="`discover-row-${row.kind}`">
    <h2 class="mb-2 text-sm font-semibold text-foreground">{{ dt(`rows.${row.kind}`) }}</h2>
    <p
      v-if="row.items.length === 0"
      class="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground"
      :data-testid="row.available ? 'discover-row-empty' : 'discover-row-unavailable'"
    >
      {{ emptyText }}
    </p>
    <ul
      v-else
      class="flex snap-x snap-mandatory items-start gap-4 overflow-x-auto pb-2 max-sm:-ms-(--shell-content-gutter) max-sm:-me-(--shell-gap) max-sm:ps-(--shell-content-gutter) max-sm:pe-(--shell-gap) max-sm:scroll-ps-(--shell-content-gutter) sm:snap-none sm:pe-8 sm:[mask-image:linear-gradient(to_right,#000_calc(100%_-_2rem),transparent)]"
    >
      <li v-for="item in row.items" :key="`${row.kind}-${item.key}`" class="w-30 shrink-0 snap-start" data-testid="discover-item">
        <DiscoverCard
          :item="item"
          :can-request="canRequest"
          :busy="requestingKey !== null"
          @open="handleOpen(item)"
          @request="handleRequest(item, $event)"
        />
      </li>
    </ul>
  </section>
</template>
