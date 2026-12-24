<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronRight, Info } from '@lucide/vue'
import type { BookRequestMediaKind, DiscoverItem, DiscoverLanguageFilter, DiscoverShelfData, DiscoverTabKey } from '@bookorbit/types'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import { basisText, noticeText, shelfTitle } from '../lib/discoverLabels'
import DiscoverCompactChart from './DiscoverCompactChart.vue'
import DiscoverListCards from './DiscoverListCards.vue'
import DiscoverRankingRow from './DiscoverRankingRow.vue'
import DiscoverShelfRow from './DiscoverShelfRow.vue'
import DiscoverSpotlightRow from './DiscoverSpotlightRow.vue'

/** One shelf: its title, how it was computed in small print, "See all", and the widget its shape calls for. */
const props = defineProps<{
  shelf: DiscoverShelfData
  tab: DiscoverTabKey
  lang: DiscoverLanguageFilter
  canRequest: boolean
  requestingKey: string | null
  /** A refresh is filling the shelves now: a missing-shelf notice says so instead. */
  filling?: boolean
}>()

const emit = defineEmits<{ open: [item: DiscoverItem]; request: [item: DiscoverItem, kind: BookRequestMediaKind] }>()

const { t } = useI18n()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}

const title = computed(() => shelfTitle(dt, props.shelf.key, props.shelf.titleParams, props.tab))
const note = computed(() => (props.shelf.shape === 'compact' ? null : basisText(dt, props.shelf.basis)))
const notice = computed(() => (props.shelf.notice && props.filling ? dt('notice.filling') : noticeText(dt, props.shelf.notice)))
/** A shelf with nothing to show yet (a ranking still gathering nights) is its title and notice alone, no empty row. */
const hasContent = computed(() =>
  props.shelf.shape === 'lists'
    ? props.shelf.lists.length > 0
    : props.shelf.items.length > 0 || props.shelf.columns.some((column) => column.items.length > 0),
)
const seeAll = computed(() => ({
  name: 'discover-shelf',
  params: { id: props.shelf.id },
  query: { ...(props.tab === 'all' ? {} : { tab: props.tab }), ...(props.lang === 'all' ? {} : { lang: props.lang }) },
}))

function handleOpen(item: DiscoverItem) {
  emit('open', item)
}

function handleRequest(item: DiscoverItem, kind: BookRequestMediaKind) {
  emit('request', item, kind)
}
</script>

<template>
  <section class="flex flex-col gap-3" :data-testid="`discover-shelf-${shelf.id}`" :data-shape="shelf.shape">
    <header class="flex items-end justify-between gap-3">
      <div class="min-w-0">
        <h2 class="text-lg leading-tight font-bold tracking-tight text-foreground sm:text-xl">{{ title }}</h2>
        <p v-if="notice" class="mt-1 flex items-start gap-1.5 text-xs text-warning" data-testid="discover-shelf-notice">
          <Info class="mt-px size-3.5 shrink-0" aria-hidden="true" />
          <span
            >{{ notice }}
            <RouterLink
              v-if="shelf.notice?.key === 'noFrenchNew' && !filling"
              :to="{ name: 'settings-account-discover' }"
              class="underline underline-offset-2 hover:text-foreground"
              data-testid="discover-notice-settings"
              >{{ dt('notice.addGoogleKey') }}</RouterLink
            ></span
          >
        </p>
        <p v-if="note" class="mt-0.5 text-xs text-muted-foreground" data-testid="discover-shelf-basis">{{ note }}</p>
      </div>
      <RouterLink
        v-if="shelf.total > 0"
        :to="seeAll"
        class="inline-flex shrink-0 items-center gap-0.5 rounded-md px-2 py-1 text-sm font-medium text-primary transition-colors hover:bg-primary/10"
        data-testid="discover-see-all"
      >
        {{ dt('seeAll') }}<ChevronRight class="size-4" aria-hidden="true" />
      </RouterLink>
    </header>

    <template v-if="hasContent">
      <DiscoverRankingRow
        v-if="shelf.shape === 'ranking'"
        :shelf="shelf"
        :can-request="canRequest"
        :requesting-key="requestingKey"
        @open="handleOpen"
        @request="handleRequest"
      />
      <DiscoverSpotlightRow
        v-else-if="shelf.shape === 'spotlight'"
        :shelf="shelf"
        :can-request="canRequest"
        :requesting-key="requestingKey"
        @open="handleOpen"
        @request="handleRequest"
      />
      <DiscoverListCards v-else-if="shelf.shape === 'lists'" :lists="shelf.lists" :lang="lang" />
      <DiscoverCompactChart
        v-else-if="shelf.shape === 'compact'"
        :shelf="shelf"
        :can-request="canRequest"
        :requesting-key="requestingKey"
        @open="handleOpen"
        @request="handleRequest"
      />
      <DiscoverShelfRow
        v-else
        :items="shelf.items"
        :can-request="canRequest"
        :requesting-key="requestingKey"
        @open="handleOpen"
        @request="handleRequest"
      />
    </template>
  </section>
</template>
