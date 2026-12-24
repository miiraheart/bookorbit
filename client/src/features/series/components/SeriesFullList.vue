<script setup lang="ts">
import { computed, toRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { breakpointsTailwind, useBreakpoints } from '@vueuse/core'
import type { BookCard, SeriesSlot } from '@bookorbit/types'

import EmptyState from '@/components/EmptyState.vue'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useDisplaySettings } from '@/composables/useDisplaySettings'
import { useInfiniteScrollSentinel } from '@/composables/useInfiniteScrollSentinel'
import SeriesSlotItem from './SeriesSlotItem.vue'
import type { SeriesBookAction } from '../types/series'

/** Every book of the series in its order, owned or not: a grid of covers, or one column of rows on a phone. */
const props = defineProps<{
  slots: SeriesSlot[]
  loading: boolean
  hasMore: boolean
  /** Box sets, other editions and unnumbered records left out of the list. */
  hidden: number
  all: boolean
}>()
const emit = defineEmits<{
  'load-more': []
  'show-all': [all: boolean]
  action: [book: BookCard, action: SeriesBookAction]
  'update:book': [book: BookCard]
}>()

const { t } = useI18n()
const { md } = useBreakpoints(breakpointsTailwind)
const { portraitCoverSize, gridGap, cardInfoMode } = useDisplaySettings()
const layout = computed(() => (md.value ? 'grid' : 'list'))
const listClass = computed(() => (md.value ? 'grid items-start' : 'flex flex-col gap-2 divide-y divide-border/60'))
const listStyle = computed(() =>
  md.value
    ? { gap: `${gridGap.value}px`, gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${portraitCoverSize.value}px), 1fr))` }
    : undefined,
)
const listed = computed(() => props.slots.flatMap((item) => (item.kind === 'extra' ? [] : [item])))
const extras = computed(() => props.slots.flatMap((item) => (item.kind === 'extra' ? [item] : [])))
const showLabel = computed(() => cardInfoMode.value === 'below-cover')

const { sentinel } = useInfiniteScrollSentinel({
  loadMore: () => emit('load-more'),
  hasMore: toRef(props, 'hasMore'),
  loading: toRef(props, 'loading'),
})

function handleShowAll() {
  emit('show-all', !props.all)
}

function handleAction(book: BookCard, action: SeriesBookAction) {
  emit('action', book, action)
}

function handleUpdate(book: BookCard) {
  emit('update:book', book)
}
</script>

<template>
  <section class="rounded-lg border border-border/70 bg-card/60 p-3">
    <div v-if="hidden > 0" class="mb-3 flex justify-end">
      <Button type="button" variant="ghost" size="sm" :aria-pressed="all" data-testid="series-show-all" @click="handleShowAll">
        {{ all ? t('seriesCatalog.list.showFewer') : t('seriesCatalog.list.showAll', { count: hidden }) }}
      </Button>
    </div>

    <EmptyState v-if="!loading && slots.length === 0" :title="t('seriesCatalog.list.empty')" />

    <ol v-if="listed.length > 0" :class="listClass" :style="listStyle" :aria-label="t('seriesCatalog.list.label')">
      <li v-for="item in listed" :key="item.entry.id" class="min-w-0" data-testid="series-slot" :data-kind="item.kind">
        <SeriesSlotItem :slot-item="item" :layout="layout" :show-label="showLabel" @action="handleAction" @update:book="handleUpdate" />
      </li>
    </ol>

    <section v-if="extras.length > 0" class="mt-7 space-y-3" data-testid="series-extras">
      <div class="border-b border-border/60 pb-2">
        <h3 class="text-sm font-semibold text-foreground">{{ t('seriesCatalog.list.extras') }}</h3>
        <p class="text-xs text-muted-foreground">{{ t('seriesCatalog.list.extrasHint') }}</p>
      </div>
      <ul :class="listClass" :style="listStyle">
        <li v-for="item in extras" :key="item.book.id" class="min-w-0">
          <SeriesSlotItem :slot-item="item" :layout="layout" :show-label="showLabel" @action="handleAction" @update:book="handleUpdate" />
        </li>
      </ul>
    </section>

    <div v-if="loading" class="mt-3" :class="listClass" :style="listStyle" aria-hidden="true">
      <Skeleton v-for="n in 6" :key="n" :class="md ? 'aspect-2/3 w-full' : 'h-20 w-full'" />
    </div>
    <div ref="sentinel" class="h-1" />
  </section>
</template>
