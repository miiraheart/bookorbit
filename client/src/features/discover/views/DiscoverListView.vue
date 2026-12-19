<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { ArrowLeft, ExternalLink, ListOrdered, Loader2 } from '@lucide/vue'
import type { BookRequestMediaKind, DiscoverItem, DiscoverListPage } from '@bookorbit/types'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import { formatRelativeTimeFromNow } from '@/i18n/formatters'
import { ApiError } from '@/lib/api-json'
import BulkRequestDock from '@/features/bulk-request/components/BulkRequestDock.vue'
import BulkSelectToggle from '@/features/bulk-request/components/BulkSelectToggle.vue'
import { useBookGridStyle } from '@/features/book/composables/useBookGridStyle'
import { fetchDiscoverList, loadMoreDiscoverList } from '../api/discover.api'
import DiscoverBookSheet from '../components/DiscoverBookSheet.vue'
import DiscoverCard from '../components/DiscoverCard.vue'
import { provideDiscoverBulk, uniquePayloads } from '../composables/useDiscoverBulk'
import { useDiscoverHidden } from '../composables/useDiscoverHidden'
import { queryLang } from '../composables/useDiscover'
import { useDiscoverRequest } from '../composables/useDiscoverRequest'
import { useDiscoverSheet } from '../composables/useDiscoverSheet'
import { DISCOVER_MESSAGE_ROOT, installDiscoverMessages } from '../i18n'

installDiscoverMessages()

/** A public Goodreads list inside BookOrbit: its ranked books with their votes, 100 at a time. */
const route = useRoute()
const { t } = useI18n()
const gridStyle = useBookGridStyle()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}

const id = computed(() => String(route.params.id ?? ''))
const page = shallowRef<DiscoverListPage | null>(null)
const loading = ref(true)
const loadingMore = ref(false)
const error = ref<string | null>(null)
const moreError = ref<string | null>(null)
const sheet = useDiscoverSheet()
const requests = useDiscoverRequest(() => load(true))
const { selection, payloadFor } = provideDiscoverBulk()
const pageItems = computed(() => uniquePayloads(page.value?.items ?? [], payloadFor))

function explain(reason: unknown): string {
  if (reason instanceof ApiError && reason.status === 429) {
    const seconds = Number(reason.errorMeta.retryAfterSeconds ?? 60)
    return dt('list.rateLimited', { seconds })
  }
  if (reason instanceof ApiError && reason.status === 503) return dt('list.paused')
  if (reason instanceof ApiError && reason.status === 404) return dt('list.notFound')
  return dt('list.failed')
}

async function load(quiet = false): Promise<void> {
  if (!quiet) loading.value = true
  try {
    page.value = await fetchDiscoverList(id.value, queryLang(route.query.lang))
    error.value = null
  } catch (reason) {
    if (!quiet) error.value = explain(reason)
  } finally {
    loading.value = false
  }
}

async function handleMore() {
  loadingMore.value = true
  moreError.value = null
  try {
    page.value = await loadMoreDiscoverList(id.value, queryLang(route.query.lang))
  } catch (reason) {
    moreError.value = explain(reason)
  } finally {
    loadingMore.value = false
  }
}

function handleOpen(item: DiscoverItem) {
  sheet.open(item)
}

function handleBulkSent() {
  void load(true)
}

function handleRequest(item: DiscoverItem, kind: BookRequestMediaKind) {
  void requests.request(item, kind)
}

function handleCloseSheet() {
  sheet.close()
}

const goodreadsUrl = computed(() => `https://www.goodreads.com/list/show/${encodeURIComponent(id.value)}`)
watch(id, () => void load(), { immediate: true })
watch(useDiscoverHidden().version, () => void load(true))
</script>

<template>
  <div class="mx-auto flex w-full max-w-7xl flex-col gap-5 pt-2 pb-10" data-testid="discover-list-view">
    <header class="flex flex-col gap-2">
      <RouterLink
        :to="{ name: 'discover' }"
        class="inline-flex w-fit items-center gap-1.5 rounded-md px-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft class="size-4" aria-hidden="true" />{{ dt('title') }}
      </RouterLink>
      <PageTitleRow :title="page?.list.title ?? dt('title')" :icon="ListOrdered" />
      <p v-if="page" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <span v-if="page.list.bookCount !== null">{{ dt('list.books', { count: page.list.bookCount }) }}</span>
        <span v-if="page.list.voters !== null">{{ dt('list.voters', { count: page.list.voters }) }}</span>
        <span v-if="page.list.fetchedAt">{{ dt('list.updated', { time: formatRelativeTimeFromNow(page.list.fetchedAt) }) }}</span>
        <a :href="goodreadsUrl" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-xs hover:text-foreground">
          <ExternalLink class="size-3.5" aria-hidden="true" />{{ dt('list.openOnGoodreads') }}
        </a>
        <BulkSelectToggle
          v-if="requests.canRequest.value && page.items.length > 0"
          class="ml-auto"
          :selecting="selection.selecting.value"
          @start="selection.start"
          @stop="selection.stop"
        />
      </p>
    </header>

    <p v-if="loading" class="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 class="size-4 animate-spin" aria-hidden="true" />{{ dt('list.loading') }}
    </p>
    <p v-else-if="error" class="rounded-lg border border-destructive/40 p-4 text-sm text-destructive" data-testid="discover-list-error">
      {{ error }}
    </p>
    <p v-else-if="page && page.items.length === 0" class="text-sm text-muted-foreground">{{ dt('list.empty') }}</p>
    <template v-else-if="page">
      <ol class="grid" :style="gridStyle" data-testid="discover-list-grid">
        <li v-for="item in page.items" :key="item.key" class="flex flex-col gap-1" data-testid="discover-list-item">
          <p class="flex items-baseline justify-between text-xs text-muted-foreground">
            <span class="text-base font-bold text-foreground tabular-nums">{{ item.rank }}</span>
            <span v-if="item.votes !== null">{{ dt('list.votes', { count: item.votes }) }}</span>
          </p>
          <DiscoverCard
            :item="item"
            :can-request="requests.canRequest.value"
            :busy="requests.requestingKey.value !== null"
            hide-rank
            @open="handleOpen(item)"
            @request="handleRequest(item, $event)"
          />
        </li>
      </ol>
      <div class="flex flex-col items-center gap-2">
        <button
          v-if="page.hasMore"
          type="button"
          class="inline-flex h-9 items-center gap-2 rounded-md border border-input px-4 text-sm font-medium hover:bg-muted disabled:opacity-50"
          :disabled="loadingMore"
          data-testid="discover-list-more"
          @click="handleMore"
        >
          <Loader2 v-if="loadingMore" class="size-4 animate-spin" aria-hidden="true" />{{ dt('list.loadMore') }}
        </button>
        <p v-if="moreError" class="text-sm text-destructive" data-testid="discover-list-more-error">{{ moreError }}</p>
      </div>
    </template>

    <BulkRequestDock v-if="requests.canRequest.value" :selection="selection" :page-items="pageItems" @sent="handleBulkSent" />
    <DiscoverBookSheet :goodreads-id="sheet.openBookId.value" @close="handleCloseSheet" />
  </div>
</template>
