<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Compass } from '@lucide/vue'
import type { BookRequestMediaKind, DiscoverItem, DiscoverLanguageFilter, DiscoverTabKey } from '@bookorbit/types'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import DiscoverFeatured from '../components/DiscoverFeatured.vue'
import DiscoverRefreshBar from '../components/DiscoverRefreshBar.vue'
import DiscoverShelfRow from '../components/DiscoverShelfRow.vue'
import DiscoverToolbar from '../components/DiscoverToolbar.vue'
import { useDiscover } from '../composables/useDiscover'
import { useDiscoverRefresh } from '../composables/useDiscoverRefresh'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'

const { t } = useI18n()
function dt(key: string): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`)
}

const discover = useDiscover()
const refresh = useDiscoverRefresh(() => discover.overview, discover.load)

const featured = computed(() => discover.page?.featured ?? null)
const rows = computed(() => {
  const all = discover.page?.rows ?? []
  const key = featured.value?.key
  return key ? all.map((row) => ({ ...row, items: row.items.filter((item) => item.key !== key) })) : all
})
const empty = computed(() => !featured.value && rows.value.every((row) => row.available && row.items.length === 0))

function handleTab(key: DiscoverTabKey) {
  discover.selectTab(key)
}

function handleLanguage(lang: DiscoverLanguageFilter) {
  discover.selectLanguage(lang)
}

function handleOpen(item: DiscoverItem) {
  discover.open(item)
}

function handleRequest(item: DiscoverItem, kind: BookRequestMediaKind) {
  void discover.request(item, kind)
}

function handleFeaturedOpen() {
  if (featured.value) handleOpen(featured.value)
}

function handleFeaturedRequest(kind: BookRequestMediaKind) {
  if (featured.value) handleRequest(featured.value, kind)
}
</script>

<template>
  <div class="mx-auto flex w-full max-w-6xl flex-col gap-5 pt-2 pb-6">
    <header class="flex flex-col gap-2">
      <PageTitleRow :title="dt('title')" :icon="Compass" />
      <p class="text-sm text-muted-foreground">{{ dt('subtitle') }}</p>
      <DiscoverRefreshBar :refreshed-at="discover.overview?.refreshedAt ?? null" :refresh="refresh" />
    </header>

    <DiscoverToolbar :tabs="discover.tabs" :tab="discover.tab" :lang="discover.lang" @update:tab="handleTab" @update:lang="handleLanguage" />

    <div v-if="discover.loading" class="flex flex-col gap-5" aria-busy="true" data-testid="discover-loading">
      <div class="h-56 animate-pulse rounded-xl bg-muted" />
      <div v-for="n in 2" :key="n" class="flex gap-4 overflow-hidden">
        <div v-for="m in 6" :key="m" class="aspect-[2/3] w-30 shrink-0 animate-pulse rounded-sm bg-muted" />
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
      <DiscoverFeatured
        v-if="featured"
        :item="featured"
        :can-request="discover.canRequest"
        :busy="discover.requestingKey !== null"
        @open="handleFeaturedOpen"
        @request="handleFeaturedRequest"
      />
      <DiscoverShelfRow
        v-for="row in rows"
        :key="row.kind"
        :row="row"
        :lang="discover.lang"
        :can-request="discover.canRequest"
        :requesting-key="discover.requestingKey"
        @open="handleOpen"
        @request="handleRequest"
      />
    </template>
  </div>
</template>
