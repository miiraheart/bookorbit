<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, Compass, Loader2 } from '@lucide/vue'
import {
  DISCOVER_GRID_SORTS,
  type BookRequestMediaKind,
  type DiscoverGridSort,
  type DiscoverItem,
  type DiscoverLanguageFilter,
  type DiscoverShelfGrid,
} from '@bookorbit/types'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import BulkRequestDock from '@/features/bulk-request/components/BulkRequestDock.vue'
import BulkSelectToggle from '@/features/bulk-request/components/BulkSelectToggle.vue'
import { useBookGridStyle } from '@/features/book/composables/useBookGridStyle'
import { fetchDiscoverShelf } from '../api/discover.api'
import DiscoverBookSheet from '../components/DiscoverBookSheet.vue'
import DiscoverCard from '../components/DiscoverCard.vue'
import DiscoverListCards from '../components/DiscoverListCards.vue'
import { useDiscoverHidden } from '../composables/useDiscoverHidden'
import { queryLang, queryTab } from '../composables/useDiscover'
import { provideDiscoverBulk, uniquePayloads } from '../composables/useDiscoverBulk'
import { useDiscoverRequest } from '../composables/useDiscoverRequest'
import { useDiscoverSheet } from '../composables/useDiscoverSheet'
import { DISCOVER_MESSAGE_ROOT, installDiscoverMessages } from '../i18n'
import { basisText, shelfTitle } from '../lib/discoverLabels'

installDiscoverMessages()

/** "See all": one shelf of one tab in full, sorted as asked, in the tab's language filter. */
const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const gridStyle = useBookGridStyle()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}

const LANGUAGES: DiscoverLanguageFilter[] = ['all', 'en', 'fr']
const id = computed(() => String(route.params.id ?? ''))
const tab = computed(() => queryTab(route.query.tab))
const lang = computed(() => queryLang(route.query.lang))
const sort = computed<DiscoverGridSort>(() =>
  DISCOVER_GRID_SORTS.includes(route.query.sort as DiscoverGridSort) ? (route.query.sort as DiscoverGridSort) : 'rank',
)
const grid = shallowRef<DiscoverShelfGrid | null>(null)
const loading = ref(true)
const failed = ref(false)
const sheet = useDiscoverSheet()
const requests = useDiscoverRequest(() => load(true))
const { selection, payloadFor } = provideDiscoverBulk()
const pageItems = computed(() => (grid.value && !grid.value.lists.length ? uniquePayloads(grid.value.items, payloadFor) : []))
let generation = 0

const title = computed(() => (grid.value ? shelfTitle(dt, grid.value.key, grid.value.titleParams, tab.value) : dt('title')))
const note = computed(() => basisText(dt, grid.value?.basis ?? null))
const back = computed(() => ({
  name: 'discover',
  query: { ...(tab.value === 'all' ? {} : { tab: tab.value }), ...(lang.value === 'all' ? {} : { lang: lang.value }) },
}))

async function load(quiet = false): Promise<void> {
  const mine = ++generation
  if (!quiet) loading.value = true
  try {
    const next = await fetchDiscoverShelf(id.value, tab.value, lang.value, sort.value)
    if (mine !== generation) return
    grid.value = next
    failed.value = false
  } catch {
    if (mine === generation && !quiet) failed.value = true
  } finally {
    if (mine === generation) loading.value = false
  }
}

function handleSort(next: DiscoverGridSort) {
  void router.replace({ query: { ...route.query, sort: next === 'rank' ? undefined : next } })
}

function handleLanguage(next: DiscoverLanguageFilter) {
  void router.replace({ query: { ...route.query, lang: next === 'all' ? undefined : next } })
}

function handleOpen(item: DiscoverItem) {
  sheet.open(item)
}

function handleRequest(item: DiscoverItem, kind: BookRequestMediaKind) {
  void requests.request(item, kind)
}

function handleCloseSheet() {
  sheet.close()
}

function handleBulkSent() {
  void load(true)
}

watch([id, tab, lang, sort], () => void load(), { immediate: true })
watch(useDiscoverHidden().version, () => void load(true))
</script>

<template>
  <div class="mx-auto flex w-full max-w-7xl flex-col gap-5 pt-2 pb-10" data-testid="discover-shelf-view">
    <header class="flex flex-col gap-2">
      <RouterLink
        :to="back"
        class="inline-flex w-fit items-center gap-1.5 rounded-md px-1 text-sm text-muted-foreground hover:text-foreground"
        data-testid="discover-shelf-back"
      >
        <ArrowLeft class="size-4" aria-hidden="true" />{{ dt('title') }} · {{ dt(`tabs.${tab}`) }}
      </RouterLink>
      <PageTitleRow :title="title" :icon="Compass" />
      <p v-if="note" class="text-sm text-muted-foreground">{{ note }}</p>
    </header>

    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div class="flex gap-1 rounded-full border p-0.5" role="group" :aria-label="dt('languageLabel')">
        <button
          v-for="entry in LANGUAGES"
          :key="entry"
          type="button"
          class="h-7 rounded-full px-3 text-xs font-medium transition-colors"
          :class="entry === lang ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'"
          :aria-pressed="entry === lang"
          :data-testid="`discover-grid-lang-${entry}`"
          @click="handleLanguage(entry)"
        >
          {{ dt(`languages.${entry}`) }}
        </button>
      </div>
      <div v-if="grid && grid.items.length > 1" class="flex flex-wrap items-center gap-1.5" role="group" :aria-label="dt('sort.label')">
        <span class="me-1 text-xs text-muted-foreground">{{ dt('sort.label') }}</span>
        <button
          v-for="entry in DISCOVER_GRID_SORTS"
          :key="entry"
          type="button"
          class="h-7 rounded-full border px-3 text-xs transition-colors"
          :class="entry === sort ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:bg-accent'"
          :aria-pressed="entry === sort"
          :data-testid="`discover-sort-${entry}`"
          @click="handleSort(entry)"
        >
          {{ dt(`sort.${entry}`) }}
        </button>
      </div>
      <BulkSelectToggle
        v-if="requests.canRequest.value && pageItems.length > 0"
        class="ms-auto"
        :selecting="selection.selecting.value"
        @start="selection.start"
        @stop="selection.stop"
      />
    </div>

    <p v-if="loading" class="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 class="size-4 animate-spin" aria-hidden="true" />{{ dt('grid.loading') }}
    </p>
    <p v-else-if="failed" class="rounded-lg border border-destructive/40 p-4 text-sm text-destructive">{{ dt('grid.failed') }}</p>
    <DiscoverListCards v-else-if="grid && grid.lists.length" :lists="grid.lists" :lang="lang" grid />
    <p v-else-if="grid && grid.items.length === 0" class="text-sm text-muted-foreground">{{ dt('grid.empty') }}</p>
    <ol v-else-if="grid" class="grid" :style="gridStyle" data-testid="discover-shelf-grid">
      <li v-for="item in grid.items" :key="item.key" class="flex flex-col gap-1" data-testid="discover-grid-item">
        <span v-if="item.rank !== null" class="text-base font-bold tabular-nums">{{ item.rank }}</span>
        <DiscoverCard
          :item="item"
          :can-request="requests.canRequest.value"
          :busy="requests.requestingKey.value !== null"
          @open="handleOpen(item)"
          @request="handleRequest(item, $event)"
        />
      </li>
    </ol>

    <BulkRequestDock v-if="requests.canRequest.value" :selection="selection" :page-items="pageItems" @sent="handleBulkSent" />
    <DiscoverBookSheet :goodreads-id="sheet.openBookId.value" @close="handleCloseSheet" />
  </div>
</template>
