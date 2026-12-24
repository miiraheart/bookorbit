<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { BookPlus, Check, Headphones, Info, Star } from '@lucide/vue'
import { BOOK_REQUEST_MEDIA_KINDS, type BookRequestMediaKind, type GoodreadsShelfRow } from '@bookorbit/types'
import BookCardHoverPanel, { type CardDockAction } from '@/features/book/components/BookCardHoverPanel.vue'
import BulkResultSheet from '@/features/bulk-request/components/BulkResultSheet.vue'
import { useBulkRequestRun } from '@/features/bulk-request/composables/useBulkRequestRun'
import { useGoodreadsBulkPayloads } from '@/features/bulk-request/composables/useGoodreadsBulkPayloads'
import { useDisplaySettings } from '@/composables/useDisplaySettings'
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'
import BookCoverSurface from '@/features/book/components/BookCoverSurface.vue'
import GoodreadsRemoteMenu from './GoodreadsRemoteMenu.vue'
import GoodreadsRemoteMenuContent from './GoodreadsRemoteMenuContent.vue'
import { isLiveRequest } from '../lib/bulk'
import type { ReadAlongAccess } from '../composables/useReadAlongAccess'
import { GOODREADS_MESSAGE_ROOT, goodreadsRequestKeys } from '../i18n'
import { coverOf } from '@/features/goodreads/lib/cover'

/**
 * A Goodreads book with no library card, in the frame BookCoverCard draws, with the same hover dock at the
 * foot of the cover (main action, panel, "...") and the title below or on the cover as the display settings
 * say, so it reads like every library card. The main action requests the book while it can be requested,
 * else opens its info.
 */
const props = defineProps<{
  row: GoodreadsShelfRow
  canRequest: boolean
  busy?: boolean
  unavailable?: boolean
  showLabel?: boolean
  selectionMode?: boolean
  selected?: boolean
  readAlongAccess?: ReadAlongAccess | null
  /** A card outside a shelf: no selection box, NEW badge or own rating under it. */
  plain?: boolean
  /** Said instead of "Not in library" when the page knows a copy may be this book. */
  pillLabel?: string
  /** Replaces "In library" on a copy the library holds, e.g. with its formats. */
  ownedLabel?: string
}>()

const emit = defineEmits<{ open: []; request: [kind: BookRequestMediaKind]; readAlong: []; toggle: [] }>()

const { t } = useI18n()
function gt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${GOODREADS_MESSAGE_ROOT}.${key}`, params)
}

const authorLine = computed(() => props.row.authors.join(', '))
const { cardInfoMode } = useDisplaySettings()
/** Title and kebab under the cover, as library cards show them in the below-cover mode; otherwise on the cover. */
const labelBelow = computed(() => props.showLabel === true && cardInfoMode.value === 'below-cover')
const dockMenuOpen = ref(false)
const completeRun = useBulkRequestRun()
const { payloadFor } = useGoodreadsBulkPayloads()
const nextKind = computed<BookRequestMediaKind | null>(() =>
  props.canRequest ? (BOOK_REQUEST_MEDIA_KINDS.find((kind) => !isLiveRequest(props.row.requests[kind])) ?? null) : null,
)
const dockAction = computed<CardDockAction>(() => {
  const kind = nextKind.value
  if (!kind) return { icon: Info, label: gt('details'), ariaLabel: gt('bookInfo'), progress: null, progressLabel: null }
  const label = gt(goodreadsRequestKeys(kind).request)
  return { icon: kind === 'ebook' ? BookPlus : Headphones, label: gt('requestShort'), ariaLabel: label, progress: null, progressLabel: null }
})

function handleDockPrimary() {
  if (props.busy && nextKind.value) return
  if (nextKind.value) emit('request', nextKind.value)
  else emit('open')
}

function handleComplete() {
  void completeRun.send('complete', [payloadFor(props.row)])
}

function handleDockMenuOpenChange(open: boolean) {
  dockMenuOpen.value = open
}

const pillText = computed(() => {
  if (props.unavailable) return gt('unavailableCopy')
  if (props.row.bookIds.length > 0) return props.ownedLabel ?? gt('inLibrary')
  if (props.row.request) return t(`bookRequests.status.${props.row.request.status}`)
  return props.pillLabel ?? gt('notInLibrary')
})

function handleCardClick() {
  if (props.selectionMode) emit('toggle')
  else emit('open')
}

function handleOpen() {
  emit('open')
}

function handleRequest(kind: BookRequestMediaKind) {
  emit('request', kind)
}

function handleReadAlong() {
  emit('readAlong')
}

function handleToggle() {
  emit('toggle')
}
</script>

<template>
  <div class="flex flex-col gap-1.5" data-testid="goodreads-remote">
    <div
      class="flex flex-col @container touch-manipulation cursor-pointer"
      :class="selectionMode ? 'select-none' : ''"
      data-testid="goodreads-open"
      @click="handleCardClick"
    >
      <div class="group">
        <BookCoverSurface
          class="book-cover-surface--spine-fitted relative w-full rounded-sm overflow-hidden transition-[box-shadow,transform,ring] duration-150 will-change-transform"
          :class="selectionMode ? '' : 'group-hover:[transform:var(--cover-hover-transform)] motion-reduce:group-hover:[transform:none]'"
          :interactive="!selectionMode"
          :style="{ aspectRatio: '2/3' }"
        >
          <BookCoverArtwork
            :src="coverOf(row)"
            :has-cover="coverOf(row) !== null"
            :title="row.title"
            :author-line="authorLine"
            :seed="row.key"
            :alt="row.title"
            frame-aspect-ratio="2/3"
            :spine="true"
            :authors="row.authors"
          />

          <div class="absolute inset-0 z-10 overflow-hidden rounded-[inherit]">
            <slot v-if="!selectionMode && $slots.badges" name="badges" />
            <div
              v-if="!selectionMode && (!$slots.badges || (row.request && row.bookIds.length === 0))"
              class="absolute top-1.5 right-1.5 z-10 pointer-events-none"
            >
              <span
                class="flex items-center rounded-full bg-black/60 px-1.5 py-0.5 text-[9px] font-bold leading-none text-white transition-opacity duration-150 group-hover:opacity-0"
                :data-testid="unavailable ? 'goodreads-unavailable' : 'goodreads-remote-pill'"
                >{{ pillText }}</span
              >
            </div>

            <div
              v-if="selectionMode"
              class="absolute inset-0 z-30 pointer-events-none rounded-sm"
              :class="selected ? 'bg-primary/20 ring-2 ring-inset ring-primary' : ''"
            >
              <div
                class="absolute top-1.5 left-1.5 h-5 w-5 rounded-xs flex items-center justify-center transition-colors"
                :class="selected ? 'bg-primary' : 'bg-black/40 border border-white/50'"
              >
                <Check v-if="selected" class="text-primary-foreground" :size="12" />
              </div>
            </div>

            <div
              v-else
              class="absolute inset-0 flex flex-col justify-between p-[clamp(6px,5cqi,12px)] transition-opacity duration-150 ease-out motion-reduce:transition-none"
              :class="
                dockMenuOpen
                  ? 'opacity-100'
                  : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-has-[:focus-visible]:opacity-100'
              "
              data-testid="goodreads-remote-overlay"
            >
              <div class="flex shrink-0 items-center justify-end gap-1">
                <slot name="actions" />
              </div>
              <BookCardHoverPanel
                class="transition-transform duration-150 ease-out motion-reduce:transition-none"
                :class="
                  dockMenuOpen ? '' : 'translate-y-1 group-hover:translate-y-0 group-has-[:focus-visible]:translate-y-0 motion-reduce:translate-y-0'
                "
                :action="dockAction"
                :own-keys="[]"
                :show-formats="false"
                :title="labelBelow ? null : row.title"
                :author="labelBelow ? null : authorLine"
                :show-menu="!labelBelow"
                :menu-label="gt('moreActions', { title: row.title })"
                @primary="handleDockPrimary"
                @quick-view="handleOpen"
                @menu-open-change="handleDockMenuOpenChange"
              >
                <template #menu>
                  <GoodreadsRemoteMenuContent
                    :row="row"
                    :can-request="canRequest"
                    :busy="busy"
                    :selected="selected"
                    :read-along-access="readAlongAccess"
                    :plain="plain"
                    :completing="completeRun.sending.value"
                    @request="handleRequest"
                    @read-along="handleReadAlong"
                    @info="handleOpen"
                    @toggle="handleToggle"
                    @complete="handleComplete"
                  >
                    <slot name="menu" />
                  </GoodreadsRemoteMenuContent>
                </template>
              </BookCardHoverPanel>
            </div>
          </div>
        </BookCoverSurface>
      </div>

      <div v-if="labelBelow" class="min-w-0 pt-1" data-testid="goodreads-remote-label">
        <div class="flex min-w-0 items-center gap-0.5">
          <span class="min-w-0 flex-1 truncate text-xs leading-5 font-medium text-foreground">{{ row.title }}</span>
          <GoodreadsRemoteMenu
            variant="label"
            :row="row"
            :can-request="canRequest"
            :busy="busy"
            :selected="selected"
            :read-along-access="readAlongAccess"
            :plain="plain"
            @request="handleRequest"
            @read-along="handleReadAlong"
            @info="handleOpen"
            @toggle="handleToggle"
          >
            <slot name="menu" />
          </GoodreadsRemoteMenu>
        </div>
        <span class="mt-0.5 block truncate text-[0.675rem] leading-[0.875rem] text-muted-foreground">{{ authorLine }}</span>
      </div>
    </div>

    <div v-if="!plain" class="flex flex-wrap items-center gap-1.5">
      <input
        type="checkbox"
        class="size-4 cursor-pointer rounded-xs border-border accent-primary"
        :checked="selected"
        :aria-label="gt('selectBook', { title: row.title })"
        data-testid="goodreads-row-select"
        @change="handleToggle"
      />
      <span
        v-if="row.isNew"
        class="rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground uppercase"
        data-testid="goodreads-new-badge"
        >{{ gt('newBadge') }}</span
      >
      <span v-if="row.rating" class="flex items-center gap-0.5" :aria-label="gt('rating', { rating: row.rating })" data-testid="goodreads-rating">
        <Star v-for="n in row.rating" :key="n" class="size-3 fill-current text-primary" aria-hidden="true" />
      </span>
    </div>
    <BulkResultSheet v-if="completeRun.batch.value" :batch="completeRun.batch.value" :open="completeRun.open.value" @close="completeRun.close" />
  </div>
</template>
