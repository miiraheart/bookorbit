<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Compass } from '@lucide/vue'
import type { BookRequestMediaKind, DiscoverItem, DiscoverLanguageFilter, DiscoverTabKey } from '@bookorbit/types'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import DiscoverBookSheet from '../components/DiscoverBookSheet.vue'
import DiscoverCustomize from '../components/DiscoverCustomize.vue'
import DiscoverHero from '../components/DiscoverHero.vue'
import DiscoverLevelRows from '../components/DiscoverLevelRows.vue'
import DiscoverRefreshBar from '../components/DiscoverRefreshBar.vue'
import DiscoverShelf from '../components/DiscoverShelf.vue'
import DiscoverToolbar from '../components/DiscoverToolbar.vue'
import BulkRequestDock from '@/features/bulk-request/components/BulkRequestDock.vue'
import BulkSelectToggle from '@/features/bulk-request/components/BulkSelectToggle.vue'
import { useDiscover } from '../composables/useDiscover'
import { provideDiscoverBulk, uniquePayloads } from '../composables/useDiscoverBulk'
import { useDiscoverRefresh } from '../composables/useDiscoverRefresh'
import { useDiscoverSheet } from '../composables/useDiscoverSheet'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import { useProgressiveList } from '../composables/useProgressiveList'

const { t } = useI18n()
function dt(key: string): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`)
}

const discover = useDiscover()
const sheet = useDiscoverSheet()
const refresh = useDiscoverRefresh(() => discover.overview, discover.load)

const hero = computed(() => discover.page?.hero ?? [])
const shelves = computed(() => discover.page?.shelves ?? [])
const empty = computed(() => hero.value.length === 0 && shelves.value.length === 0)
const { shown: shownShelves } = useProgressiveList(shelves)
const { selection, payloadFor } = provideDiscoverBulk()
const CARD_SHAPES = new Set(['row', 'ranking'])
/** The books the page shows as cards, which are the ones select mode can pick: shelves of covers and the top 10s. */
const pageItems = computed(() =>
  uniquePayloads(
    shelves.value.filter((shelf) => CARD_SHAPES.has(shelf.shape)).flatMap((shelf) => shelf.items),
    payloadFor,
  ),
)
const sourcesOff = computed(() => {
  const off = discover.page?.disabledSources ?? []
  return off.length ? t(`${DISCOVER_MESSAGE_ROOT}.sources.off`, { names: off.map((key) => t(`${DISCOVER_MESSAGE_ROOT}.sources.names.${key}`)).join(', ') }) : null
})

function handleTab(key: DiscoverTabKey) {
  discover.selectTab(key)
}

function handleLanguage(lang: DiscoverLanguageFilter) {
  discover.selectLanguage(lang)
}

function handleOpen(item: DiscoverItem) {
  sheet.open(item)
}

function handleRequest(item: DiscoverItem, kind: BookRequestMediaKind) {
  void discover.request(item, kind)
}

function handleCloseSheet() {
  sheet.close()
}

function handleSaved() {
  void discover.loadTab(true)
}

function handleBulkSent() {
  void discover.loadTab(true)
}
</script>

<template>
  <div class="mx-auto flex w-full max-w-7xl flex-col gap-6 pt-2 pb-10">
    <header class="flex flex-col gap-2">
      <PageTitleRow :title="dt('title')" :icon="Compass" />
      <p class="text-sm text-muted-foreground">{{ dt('subtitle') }}</p>
      <DiscoverRefreshBar :refreshed-at="discover.overview?.refreshedAt ?? null" :refresh="refresh" />
    </header>

    <RouterLink
      v-if="sourcesOff"
      :to="{ name: 'settings-account-discover' }"
      class="text-xs text-muted-foreground hover:text-foreground hover:underline"
      data-testid="discover-sources-off"
      >{{ sourcesOff }}</RouterLink
    >

    <div class="flex flex-col gap-3 sm:flex-row sm:items-start">
      <div class="min-w-0 flex-1">
        <DiscoverToolbar :tabs="discover.tabs" :tab="discover.tab" :lang="discover.lang" @update:tab="handleTab" @update:lang="handleLanguage" />
      </div>
      <BulkSelectToggle
        v-if="discover.canRequest && pageItems.length > 0"
        :selecting="selection.selecting.value"
        @start="selection.start"
        @stop="selection.stop"
      />
      <DiscoverCustomize v-if="discover.page" :preferences="discover.page.preferences" @saved="handleSaved" />
    </div>

    <div v-if="discover.loading" class="flex flex-col gap-6" aria-busy="true" data-testid="discover-loading">
      <div class="h-64 animate-pulse rounded-2xl bg-muted" />
      <div v-for="n in 3" :key="n" class="flex gap-4 overflow-hidden">
        <div v-for="m in 7" :key="m" class="aspect-[2/3] w-30 shrink-0 animate-pulse rounded-sm bg-muted" />
      </div>
    </div>

    <p v-else-if="discover.failed" class="rounded-lg border border-destructive/40 p-4 text-sm text-destructive" data-testid="discover-failed">
      {{ dt('loadFailed') }}
    </p>

    <div v-else-if="empty" class="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center" data-testid="discover-empty">
      <Compass class="size-6 text-muted-foreground" aria-hidden="true" />
      <p class="text-sm font-medium text-foreground">{{ dt('empty') }}</p>
      <p class="text-sm text-muted-foreground">{{ discover.overview?.refreshedAt ? dt('emptyHint') : dt('neverRefreshed') }}</p>
    </div>

    <template v-else>
      <DiscoverHero :picks="hero" :can-request="discover.canRequest" :requesting-key="discover.requestingKey" @open="handleOpen" @request="handleRequest" />
      <DiscoverLevelRows v-if="discover.page?.levels" :levels="discover.page.levels" />
      <DiscoverShelf
        v-for="shelf in shownShelves"
        :key="shelf.id"
        :shelf="shelf"
        :tab="discover.tab"
        :lang="discover.lang"
        :can-request="discover.canRequest"
        :requesting-key="discover.requestingKey"
        :filling="refresh.running"
        @open="handleOpen"
        @request="handleRequest"
      />
    </template>

    <BulkRequestDock v-if="discover.canRequest" :selection="selection" :page-items="pageItems" @sent="handleBulkSent" />
    <DiscoverBookSheet :goodreads-id="sheet.openBookId.value" @close="handleCloseSheet" />
  </div>
</template>
