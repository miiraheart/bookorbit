<script setup lang="ts">
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { EyeOff, ListPlus, Loader2, Search, Star } from '@lucide/vue'
import type { BookRequestMediaKind } from '@bookorbit/types'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import GoodreadsDetailCover from '@/features/goodreads/components/detail/GoodreadsDetailCover.vue'
import GoodreadsDetailMain from '@/features/goodreads/components/detail/GoodreadsDetailMain.vue'
import GoodreadsDetailRail from '@/features/goodreads/components/detail/GoodreadsDetailRail.vue'
import GoodreadsReadAlongPairButton from '@/features/goodreads/components/readalong/GoodreadsReadAlongPairButton.vue'
import NextUpMenuItems from '@/features/next-up/components/NextUpMenuItems.vue'
import GetCompleteButton from '@/features/bulk-request/components/GetCompleteButton.vue'
import { useGoodreadsBulkPayloads } from '@/features/bulk-request/composables/useGoodreadsBulkPayloads'
import { useGetCompleteAccess } from '@/features/bulk-request/composables/useGetCompleteAccess'
import { formatNumber } from '@/i18n/formatters'
import { queryLang } from '../composables/useDiscover'
import { useDiscoverBook } from '../composables/useDiscoverBook'
import { useDiscoverHidden } from '../composables/useDiscoverHidden'
import { searchFor, seenItem } from '../composables/useDiscoverSheet'
import DiscoverHideMenuItems from './DiscoverHideMenuItems.vue'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import { formatRelease, heldBookId } from '../lib/discoverItem'
import { appearanceLine } from '../lib/discoverLabels'
import { coverOf } from '@/features/goodreads/lib/cover'

/**
 * A book that is not on the shelf, inside BookOrbit: what the page showed of it at once, then the Goodreads
 * book page's synopsis and details (Google Books or Open Library by ISBN when Goodreads has none), why it is on
 * Discover, and its requests, Get complete right under them. "View on Goodreads" stays a quiet
 * link inside it, never the default. Esc or the back button closes it.
 */
const props = defineProps<{ goodreadsId: string | null }>()
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}

const route = useRoute()
const book = useDiscoverBook(
  () => props.goodreadsId,
  () => queryLang(route.query.lang),
  seenItem,
)
const { item, candidate, cards, libraryCopy, owned, series, loading, failed, requestableKinds, requesting } = book
const open = computed(() => props.goodreadsId !== null)
const canGetComplete = useGetCompleteAccess()
const { payloadFor } = useGoodreadsBulkPayloads()
const completePayload = computed(() => (item.value && canGetComplete.value && requestableKinds.value.length > 0 ? payloadFor(item.value) : null))
const { version: hiddenVersion } = useDiscoverHidden()
const why = computed(() => {
  const current = item.value
  if (!current) return []
  const lines = current.appearances.map((place) => appearanceLine(dt, place))
  return [...new Set(lines)]
})
const authorTo = computed(() => (book.detail.value?.authorId ? { name: 'author-detail', params: { id: book.detail.value.authorId } } : null))
const announcement = computed(() => (item.value ? { date: formatRelease(item.value.releaseDate), publisher: item.value.publisher } : null))
const nextUpId = computed(() => (item.value ? heldBookId(item.value) : null))
const notice = computed(() => {
  const status = book.detail.value?.detailStatus
  return status === 'rate-limited' ? dt('sheet.rateLimited') : status === 'unavailable' ? dt('sheet.unavailable') : null
})

watch(hiddenVersion, () => {
  if (open.value) emit('close')
})

function handleOpenChange(next: boolean) {
  if (!next) emit('close')
}

function handleRequest(kind: BookRequestMediaKind) {
  void book.request(kind)
}

function handleReload() {
  void book.load()
}
</script>

<template>
  <Sheet :open="open" @update:open="handleOpenChange">
    <SheetContent side="right" class="w-full gap-0 overflow-y-auto p-0 sm:max-w-4xl" data-testid="discover-book-sheet">
      <SheetTitle class="sr-only">{{ item?.title ?? dt('sheet.loading') }}</SheetTitle>
      <SheetDescription class="sr-only">{{ item?.authors.join(', ') ?? '' }}</SheetDescription>
      <p v-if="loading && !item" class="flex items-center gap-2 p-6 text-sm text-muted-foreground">
        <Loader2 class="size-4 animate-spin" aria-hidden="true" />{{ dt('sheet.loading') }}
      </p>
      <p v-else-if="failed && !item" class="p-6 text-sm text-destructive" data-testid="discover-sheet-failed">{{ dt('sheet.failed') }}</p>
      <div v-else-if="item" class="@container/book-detail relative p-4 pt-12 sm:p-6 sm:pt-12">
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <button
              type="button"
              class="absolute top-3 left-4 inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-3 text-sm hover:bg-muted sm:left-6"
              data-testid="discover-sheet-hide"
            >
              <EyeOff class="size-4" aria-hidden="true" />{{ dt('hidden.menu') }}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" :collision-padding="8">
            <DiscoverHideMenuItems :item="item" />
          </DropdownMenuContent>
        </DropdownMenu>
        <div
          class="flex flex-col gap-5 @min-[46rem]/book-detail:grid @min-[46rem]/book-detail:grid-cols-[clamp(10rem,22cqi,14rem)_minmax(16rem,1fr)_clamp(13rem,26cqi,16rem)] @min-[46rem]/book-detail:gap-x-6"
        >
          <GoodreadsDetailCover
            :row="item"
            :cover-src="coverOf(item)"
            :requestable-kinds="requestableKinds"
            :requesting="requesting"
            :library-copy="libraryCopy"
            @request="handleRequest"
            @reload="handleReload"
          >
            <template #read-along-pair="{ row: slotRow, reload }">
              <GoodreadsReadAlongPairButton :row="slotRow" :cards="cards" @changed="reload" />
            </template>
            <template #after-requests>
              <GetCompleteButton v-if="completePayload" :payload="completePayload" />
              <RouterLink
                v-if="!item.matched"
                :to="searchFor(item)"
                class="inline-flex h-9 items-center justify-center gap-2 rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                data-testid="discover-sheet-search"
              >
                <Search class="size-4" aria-hidden="true" />{{ dt('searchInApp') }}
              </RouterLink>
            </template>
          </GoodreadsDetailCover>
          <div class="flex min-w-0 flex-col gap-3 @min-[46rem]/book-detail:col-start-2 @min-[46rem]/book-detail:row-start-1">
            <GoodreadsDetailMain
              :row="item"
              :candidate="candidate"
              :looking-up="loading"
              :cards="cards"
              :series-label="series"
              :author-to="authorTo"
              :original-title="item.originalTitle"
              hide-reading
            />
            <div
              v-if="notice"
              class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground"
              data-testid="discover-sheet-notice"
            >
              <span>{{ notice }}</span>
              <button
                type="button"
                class="font-medium text-primary hover:underline disabled:opacity-50"
                :disabled="loading"
                data-testid="discover-sheet-retry"
                @click="handleReload"
              >
                {{ dt('sheet.retry') }}
              </button>
            </div>
            <section class="rounded-xl border border-border bg-card px-4 py-3.5" data-testid="discover-sheet-why">
              <p class="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">{{ dt('sheet.why') }}</p>
              <p v-if="item.avgRating !== null" class="mt-2 flex items-center gap-1.5 text-sm">
                <Star class="size-4 fill-current text-primary" aria-hidden="true" />
                {{ dt('sheet.average', { rating: formatNumber(item.avgRating, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }) }}
                <span v-if="item.ratingsCount" class="text-muted-foreground">{{ dt('sheet.averageCount', { count: item.ratingsCount }) }}</span>
              </p>
              <ul class="mt-2 flex flex-col gap-1 text-sm">
                <li v-for="line in why" :key="line" class="flex gap-2"><span class="text-primary" aria-hidden="true">•</span>{{ line }}</li>
              </ul>
            </section>
            <section v-if="cards.length" class="rounded-xl border border-border bg-card px-4 py-3.5" data-testid="discover-sheet-library">
              <p class="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">{{ dt('sheet.inLibrary') }}</p>
              <ul class="mt-2 flex flex-col gap-1 text-sm">
                <li v-for="card in cards" :key="card.id">
                  <RouterLink :to="{ name: 'book-detail', params: { bookId: card.id } }" class="text-primary hover:underline">{{
                    card.title
                  }}</RouterLink>
                </li>
              </ul>
              <DropdownMenu v-if="nextUpId !== null">
                <DropdownMenuTrigger as-child>
                  <button
                    type="button"
                    class="mt-3 inline-flex h-8 items-center gap-1.5 rounded-md border border-input px-3 text-sm hover:bg-muted"
                    data-testid="discover-sheet-next-up"
                  >
                    <ListPlus class="size-4" aria-hidden="true" />{{ dt('sheet.nextUp') }}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" :collision-padding="8">
                  <NextUpMenuItems :book-id="nextUpId" />
                </DropdownMenuContent>
              </DropdownMenu>
            </section>
          </div>
          <GoodreadsDetailRail :row="item" :candidate="candidate" :owned="owned" :announcement="announcement" hide-added hide-empty />
        </div>
      </div>
    </SheetContent>
  </Sheet>
</template>
