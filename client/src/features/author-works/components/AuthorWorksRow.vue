<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Star } from '@lucide/vue'
import type { AuthorWork, BookCard, BookRequestMediaKind } from '@bookorbit/types'
import { useDisplaySettings } from '@/composables/useDisplaySettings'
import GoodreadsRemoteCard from '@/features/goodreads/components/GoodreadsRemoteCard.vue'
import ReadAlongPairPanel from '@/features/goodreads/components/readalong/ReadAlongPairPanel.vue'
import BulkRequestDock from '@/features/bulk-request/components/BulkRequestDock.vue'
import BulkSelectable from '@/features/bulk-request/components/BulkSelectable.vue'
import BulkSelectToggle from '@/features/bulk-request/components/BulkSelectToggle.vue'
import { useBulkSelection } from '@/features/bulk-request/composables/useBulkSelection'
import { useGoodreadsBulkPayloads } from '@/features/bulk-request/composables/useGoodreadsBulkPayloads'
import type { AuthorWorksState } from '../composables/useAuthorWorks'
import { AUTHOR_WORKS_MESSAGE_ROOT, installAuthorWorksMessages } from '../i18n'
import { hardcoverBookUrl, toShelfRow } from '../lib/authorWorkRow'

installAuthorWorksMessages()

/**
 * The author's works that are not in the library: dimmed covers, most read first, each with its
 * requests in the kebab. The title and kebab sit under the cover whatever the display setting, so
 * a request never needs a hover. The barely read works wait behind "Show all".
 */
const props = withDefaults(defineProps<{ state: AuthorWorksState; layout?: 'strip' | 'grid'; size?: 'md' | 'lg' }>(), {
  layout: 'strip',
  size: 'md',
})

const { t, locale } = useI18n()
function at(key: string, params: Record<string, unknown> = {}): string {
  return t(`${AUTHOR_WORKS_MESSAGE_ROOT}.${key}`, params)
}

const NO_CARDS: BookCard[] = []
const { portraitCoverSize, portraitGridGap } = useDisplaySettings()
const entries = computed(() => props.state.visible.map((work) => ({ work, row: toShelfRow(work) })))
const selection = useBulkSelection(() => props.state.canRequest)
const { payloadFor } = useGoodreadsBulkPayloads()
const pageItems = computed(() => entries.value.map((entry) => payloadFor(entry.row)))
const listStyle = computed(() =>
  props.layout === 'grid'
    ? { gap: `${portraitGridGap.value}px`, gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${portraitCoverSize.value}px), 1fr))` }
    : undefined,
)
const itemWidth = computed(() => (props.layout === 'grid' ? '' : props.size === 'lg' ? 'w-31 shrink-0' : 'w-30 shrink-0'))

function ratingText(work: AuthorWork): string {
  return (work.rating ?? 0).toLocaleString(locale.value, { minimumFractionDigits: 1, maximumFractionDigits: 2 })
}

function handleOpen(work: AuthorWork) {
  window.open(hardcoverBookUrl(work.slug), '_blank', 'noopener,noreferrer')
}

function handleRequest(work: AuthorWork, kind: BookRequestMediaKind) {
  void props.state.request(work, kind)
}

function handleReadAlong(work: AuthorWork) {
  props.state.openReadAlong(work)
}

function handleReadAlongOpen(open: boolean) {
  if (!open) props.state.openReadAlong(null)
}

function handleChanged() {
  void props.state.load()
}

function handleToggleAll() {
  props.state.toggleShowAll()
}

function handleSelect(row: ReturnType<typeof toShelfRow>) {
  selection.toggle(payloadFor(row))
}
</script>

<template>
  <section v-if="state.remote.length > 0" data-testid="author-works-remote">
    <div class="mb-2 flex items-center justify-between gap-2">
      <h3 class="text-sm font-semibold text-foreground">{{ at('notInLibrary') }}</h3>
      <span class="flex-1" />
      <BulkSelectToggle v-if="state.canRequest" :selecting="selection.selecting.value" @start="selection.start" @stop="selection.stop" />
      <button
        v-if="state.minorCount > 0"
        type="button"
        class="rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        :aria-pressed="state.showAll"
        data-testid="author-works-show-all"
        @click="handleToggleAll"
      >
        {{ state.showAll ? at('showFewer') : at('showAll', { count: state.minorCount }) }}
      </button>
    </div>
    <ul :class="layout === 'grid' ? 'grid w-full items-start' : 'flex items-start gap-6 overflow-x-auto pb-2'" :style="listStyle">
      <li
        v-for="entry in entries"
        :key="entry.work.slug"
        class="author-work flex min-w-0 flex-col gap-1"
        :class="itemWidth"
        data-testid="author-work"
      >
        <BulkSelectable
          :selecting="selection.selecting.value"
          :selected="selection.isSelected(entry.row.key)"
          :title="entry.work.title"
          @toggle="handleSelect(entry.row)"
        >
          <GoodreadsRemoteCard
            plain
            :row="entry.row"
            :can-request="state.canRequest"
            :busy="state.requestingSlug !== null"
            show-label
            :read-along-access="state.readAlongAccess"
            @open="handleOpen(entry.work)"
            @request="handleRequest(entry.work, $event)"
            @read-along="handleReadAlong(entry.work)"
          />
        </BulkSelectable>
        <p class="flex items-center gap-1 text-[11px] leading-4 text-muted-foreground" data-testid="author-work-stats">
          <template v-if="entry.work.rating !== null">
            <Star class="size-3 shrink-0 fill-current text-primary" aria-hidden="true" />
            <span :title="at('rating', { rating: ratingText(entry.work) })">{{ ratingText(entry.work) }}</span>
            <span aria-hidden="true">·</span>
          </template>
          <span class="truncate">{{ at('readers', { count: entry.work.readers }) }}</span>
        </p>
      </li>
    </ul>
    <BulkRequestDock v-if="state.canRequest" :selection="selection" :page-items="pageItems" @sent="handleChanged" />
    <ReadAlongPairPanel
      :open="state.readAlongRow !== null"
      :row="state.readAlongRow"
      :cards="NO_CARDS"
      @update:open="handleReadAlongOpen"
      @changed="handleChanged"
    />
  </section>
</template>

<style scoped>
.author-work :deep(.book-cover-surface) {
  opacity: 0.6;
  transition: opacity 150ms ease;
}
.author-work:hover :deep(.book-cover-surface),
.author-work:focus-within :deep(.book-cover-surface) {
  opacity: 1;
}
</style>
