<script setup lang="ts">
import { computed, onActivated, onDeactivated, onMounted, ref, toRef, watch } from 'vue'
import { toast } from 'vue-sonner'
import { useI18n } from 'vue-i18n'
import { breakpointsTailwind, useBreakpoints } from '@vueuse/core'
import type { BookCard, SeriesSlot } from '@bookorbit/types'

import EmptyState from '@/components/EmptyState.vue'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useDisplaySettings } from '@/composables/useDisplaySettings'
import { useInfiniteScrollSentinel } from '@/composables/useInfiniteScrollSentinel'
import { useBookRequestProgress } from '@/features/book-requests/composables/useBookRequestProgress'
import { useCoalescedRefresh } from '@/features/book-requests/composables/useCoalescedRefresh'
import { useRequestLanguageDefault } from '@/features/book-requests/composables/useRequestDestinationDefault'
import BulkRequestDock from '@/features/bulk-request/components/BulkRequestDock.vue'
import BulkSelectable from '@/features/bulk-request/components/BulkSelectable.vue'
import BulkSelectToggle from '@/features/bulk-request/components/BulkSelectToggle.vue'
import { useBulkSelection } from '@/features/bulk-request/composables/useBulkSelection'
import { isRequestable, requestablePayloads, seriesEntryKey, seriesEntryPayload } from '../lib/series-request'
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
  seriesName: string
  canRequest: boolean
  /** Loads the pages not shown yet, so "all missing" is the whole series. */
  loadRest: () => Promise<boolean>
  /** The list is being read again behind what is shown. */
  refreshing: boolean
}>()
const emit = defineEmits<{
  'load-more': []
  'show-all': [all: boolean]
  /** A request was sent, or one moved on: the list is worth reading again. */
  changed: []
  action: [book: BookCard, action: SeriesBookAction]
  'update:book': [book: BookCard]
}>()

type ListedSlot = Exclude<SeriesSlot, { kind: 'extra' }>

/** Every read works the whole series out again, and a batch asks for one book every 15 seconds at most. */
const CHANGE_REFRESH_WINDOW_MS = 15_000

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

const language = useRequestLanguageDefault()
onMounted(() => void language.load())
const selection = useBulkSelection()
const askable = computed(() => (props.canRequest ? requestablePayloads(props.slots, props.seriesName, language.resolveLanguage(null)) : []))
const gathering = ref(false)
/** The pages not loaded yet may hold the missing books. */
const mayAskAll = computed(() => askable.value.length > 0 || (props.canRequest && props.hasMore))
const requestableKeys = computed(() => new Set(props.slots.filter(isRequestable).map((slot) => seriesEntryKey(slot.entry.id))))

// A picked book somebody asked for meanwhile, or that arrived, leaves the selection with its checkbox.
watch(requestableKeys, (keys) => {
  const kept = selection.items.value.filter((item) => keys.has(item.key))
  if (kept.length === selection.count.value) return
  selection.clear()
  selection.selectAll(kept)
})

function payloadOf(item: ListedSlot) {
  return seriesEntryPayload(item.entry, props.seriesName, language.resolveLanguage(null))
}

function isAskable(item: SeriesSlot): boolean {
  return props.canRequest && isRequestable(item)
}

/** Nothing is sent here: the bar opens with the book picked, and sending is its own click. */
function handleRequest(item: ListedSlot) {
  selection.start()
  selection.selectAll([payloadOf(item)])
}

async function handleRequestAll() {
  gathering.value = true
  const whole = await props.loadRest()
  gathering.value = false
  if (!whole) return void toast.error(t('seriesCatalog.request.notWhole'))
  const count = askable.value.length
  if (count === 0) return void toast.info(t('seriesCatalog.request.none'))
  if (requestableKeys.value.size > count) toast.info(t('seriesCatalog.request.firstOnly', { count }))
  selection.start()
  selection.selectAll(askable.value)
}

function handleToggle(item: ListedSlot) {
  selection.toggle(payloadOf(item))
}

// The view is kept alive behind other pages, and reads its list again when it comes back.
const active = ref(true)
onActivated(() => {
  active.value = true
})
onDeactivated(() => {
  active.value = false
})

function handleChanged() {
  if (active.value) emit('changed')
}

const refreshSoon = useCoalescedRefresh(handleChanged, CHANGE_REFRESH_WINDOW_MS)
if (props.canRequest) useBookRequestProgress().onRequestsChanged(refreshSoon)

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
    <div v-if="hidden > 0 || mayAskAll || selection.selecting.value" class="mb-3 flex flex-wrap items-center justify-end gap-2">
      <Button
        v-if="mayAskAll && !selection.selecting.value"
        type="button"
        size="sm"
        :disabled="gathering"
        data-testid="series-request-all"
        @click="handleRequestAll"
      >
        {{ t('seriesCatalog.request.all') }}
      </Button>
      <BulkSelectToggle
        v-if="!gathering && (askable.length > 0 || selection.selecting.value)"
        :selecting="selection.selecting.value"
        @start="selection.start"
        @stop="selection.stop"
      />
      <Button v-if="hidden > 0" type="button" variant="ghost" size="sm" data-testid="series-show-all" @click="handleShowAll">
        {{ all ? t('seriesCatalog.list.showFewer') : t('seriesCatalog.list.showAll', { count: hidden }) }}
      </Button>
    </div>

    <EmptyState v-if="!loading && slots.length === 0" :title="t('seriesCatalog.list.empty')" />

    <ol v-if="listed.length > 0" :class="listClass" :style="listStyle" :aria-label="t('seriesCatalog.list.label')">
      <li v-for="item in listed" :key="item.entry.id" class="min-w-0" data-testid="series-slot" :data-kind="item.kind">
        <BulkSelectable
          :selecting="selection.selecting.value && isAskable(item)"
          :selected="selection.isSelected(seriesEntryKey(item.entry.id))"
          :title="item.entry.title"
          @toggle="handleToggle(item)"
        >
          <SeriesSlotItem
            :slot-item="item"
            :layout="layout"
            :show-label="showLabel"
            :can-request="canRequest && !selection.selecting.value"
            @action="handleAction"
            @update:book="handleUpdate"
            @request="handleRequest(item)"
          />
        </BulkSelectable>
      </li>
    </ol>

    <section v-if="extras.length > 0" class="mt-7 space-y-3" data-testid="series-extras">
      <div class="border-b border-border/60 pb-2">
        <h3 class="text-sm font-semibold text-foreground">{{ t('seriesCatalog.list.extras') }}</h3>
        <p class="text-xs text-muted-foreground">{{ t('seriesCatalog.list.extrasHint') }}</p>
      </div>
      <ul :class="listClass" :style="listStyle">
        <li v-for="item in extras" :key="item.book.id" class="min-w-0">
          <SeriesSlotItem
            :slot-item="item"
            :layout="layout"
            :show-label="showLabel"
            :can-request="false"
            @action="handleAction"
            @update:book="handleUpdate"
          />
        </li>
      </ul>
    </section>

    <div v-if="loading && !refreshing" class="mt-3" :class="listClass" :style="listStyle" aria-hidden="true">
      <Skeleton v-for="n in 6" :key="n" :class="md ? 'aspect-2/3 w-full' : 'h-20 w-full'" />
    </div>
    <div ref="sentinel" class="h-1" />
    <BulkRequestDock v-if="canRequest" :selection="selection" :page-items="askable" @sent="refreshSoon" />
  </section>
</template>
