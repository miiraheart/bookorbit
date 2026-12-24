<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { BookPlus, Headphones, Info, Sparkles } from '@lucide/vue'
import { BOOK_REQUEST_MEDIA_KINDS, type BookRequestMediaKind, type DiscoverHeroPick } from '@bookorbit/types'
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'
import { GOODREADS_MESSAGE_ROOT, goodreadsRequestKeys } from '@/features/goodreads/i18n'
import { isLiveRequest } from '@/features/goodreads/lib/bulk'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import { canRequestItem } from '../lib/discoverItem'
import { heroReason } from '../lib/discoverLabels'
import GoodreadsRemoteMenu from '@/features/goodreads/components/GoodreadsRemoteMenu.vue'
import DiscoverHideMenuItems from './DiscoverHideMenuItems.vue'

/** One featured pick: its cover over a blurred copy of it, why it is featured, its blurb, and its requests. */
const props = defineProps<{ pick: DiscoverHeroPick; canRequest: boolean; busy: boolean }>()

const emit = defineEmits<{ open: []; request: [kind: BookRequestMediaKind] }>()

const { t } = useI18n()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}

const item = computed(() => props.pick.item)
/** A winner known by title only has nothing to ask for by: as on the cards, it offers a search instead. */
const requestKinds = computed<BookRequestMediaKind[]>(() =>
  props.canRequest && canRequestItem(item.value) && item.value.bookIds.length === 0
    ? BOOK_REQUEST_MEDIA_KINDS.filter((kind) => !isLiveRequest(item.value.requests[kind]))
    : [],
)

function handleOpen() {
  emit('open')
}

function handleRequest(kind: BookRequestMediaKind) {
  emit('request', kind)
}
</script>

<template>
  <div class="relative isolate flex gap-4 p-4 sm:gap-6 sm:p-6" data-testid="discover-featured">
    <div class="absolute inset-0 -z-10 opacity-40 blur-2xl saturate-150" aria-hidden="true">
      <BookCoverArtwork :src="item.coverUrl" :has-cover="item.coverUrl !== null" :title="item.title" :seed="item.key" frame-aspect-ratio="2/3" />
    </div>
    <div class="absolute inset-0 -z-10 bg-gradient-to-r from-card via-card/90 to-card/60" aria-hidden="true" />
    <button
      type="button"
      class="relative aspect-[2/3] w-28 shrink-0 overflow-hidden rounded-lg shadow-xl shadow-black/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:w-40"
      :aria-label="dt('hero.open')"
      @click="handleOpen"
    >
      <BookCoverArtwork
        :src="item.coverUrl"
        :has-cover="item.coverUrl !== null"
        :title="item.title"
        :authors="item.authors"
        :seed="item.key"
        frame-aspect-ratio="2/3"
        loading="eager"
      />
    </button>
    <div class="flex min-w-0 flex-1 flex-col gap-2">
      <p
        class="inline-flex w-fit items-center gap-1 rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-semibold text-primary"
        data-testid="discover-hero-reason"
      >
        <Sparkles class="size-3.5" aria-hidden="true" />{{ heroReason(dt, pick) }}
      </p>
      <h2 class="line-clamp-2 text-xl leading-tight font-bold sm:text-3xl">{{ item.title }}</h2>
      <p class="truncate text-sm text-muted-foreground">{{ item.authors.join(', ') }}</p>
      <p v-if="item.description" class="line-clamp-3 max-w-2xl text-sm leading-relaxed text-foreground sm:line-clamp-4">{{ item.description }}</p>
      <div class="mt-auto flex flex-wrap gap-2 pt-1">
        <button
          type="button"
          class="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          data-testid="discover-hero-open"
          @click="handleOpen"
        >
          <Info class="size-4" aria-hidden="true" />{{ dt('hero.open') }}
        </button>
        <button
          v-for="kind in requestKinds"
          :key="kind"
          type="button"
          class="inline-flex h-9 items-center gap-1.5 rounded-md border border-input bg-background/80 px-3 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-50"
          :disabled="busy"
          :data-testid="`discover-hero-request-${kind}`"
          @click="handleRequest(kind)"
        >
          <component :is="kind === 'ebook' ? BookPlus : Headphones" class="size-4" aria-hidden="true" />
          {{ t(`${GOODREADS_MESSAGE_ROOT}.${goodreadsRequestKeys(kind).request}`) }}
        </button>
        <span class="inline-flex h-9 items-center rounded-md border border-input bg-background/80 px-1.5" data-testid="discover-hero-menu">
          <GoodreadsRemoteMenu
            variant="row"
            plain
            :row="item"
            :can-request="requestKinds.length > 0"
            :busy="busy"
            @request="handleRequest"
            @info="handleOpen"
          >
            <DiscoverHideMenuItems :item="item" />
          </GoodreadsRemoteMenu>
        </span>
      </div>
    </div>
  </div>
</template>
