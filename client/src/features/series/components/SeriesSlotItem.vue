<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import { BookOpen, BookPlus, Check, Headphones } from '@lucide/vue'
import type { BookCard, SeriesSlot } from '@bookorbit/types'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { hardcoverBookUrl, toShelfRow } from '@/features/author-works/lib/authorWorkRow'
import BookCoverCard from '@/features/book/components/BookCoverCard.vue'
import BookListRow from '@/features/book/components/BookListRow.vue'
import RequestStatusBadge from '@/features/book-requests/components/RequestStatusBadge.vue'
import { requestDetailRoute } from '@/features/goodreads/lib/requestToast'
import GoodreadsRemoteCard from '@/features/goodreads/components/GoodreadsRemoteCard.vue'
import GoodreadsRemoteRow from '@/features/goodreads/components/GoodreadsRemoteRow.vue'
import { installGoodreadsMessages } from '@/features/goodreads/i18n'
import { releaseDateLabel } from '../lib/release-date'
import { isRequestable } from '../lib/series-request'
import { seriesPositionToken } from '../lib/series-unit-label'
import type { SeriesBookAction } from '../types/series'

installGoodreadsMessages()

/** One place in the full series: its number and where it stands, over the card or row the app already has for such a book. */
const props = defineProps<{ slotItem: SeriesSlot; layout: 'grid' | 'list'; showLabel: boolean; canRequest: boolean }>()
const emit = defineEmits<{ action: [book: BookCard, action: SeriesBookAction]; 'update:book': [book: BookCard]; request: [] }>()

const { t } = useI18n()
const entry = computed(() => (props.slotItem.kind === 'extra' ? null : props.slotItem.entry))
const book = computed(() => ('book' in props.slotItem ? props.slotItem.book : null))
const owned = computed(() => (props.slotItem.kind === 'owned' ? props.slotItem : null))
const blocked = computed(() => (props.slotItem.kind === 'missing' && props.canRequest ? props.slotItem.blocked : null))
/** The books in the library to look at before anything is asked for. */
const candidates = computed(() => {
  if (props.slotItem.kind === 'check') return props.slotItem.candidates
  return blocked.value?.reason === 'held' ? [blocked.value] : []
})
const requests = computed(() => ('requests' in props.slotItem ? props.slotItem.requests : []))
const requestable = computed(() => props.canRequest && isRequestable(props.slotItem))
const position = computed(() => (entry.value?.position ? seriesPositionToken(t, entry.value.position, null) : null))
const release = computed(() => {
  if (props.slotItem.kind !== 'upcoming') return null
  return releaseDateLabel(props.slotItem.entry) ?? t('seriesCatalog.list.noDate')
})
const pillLabel = computed(() => {
  if (props.slotItem.kind === 'check') return t('seriesCatalog.list.check')
  return props.slotItem.kind === 'upcoming' ? t('seriesCatalog.list.upcoming') : undefined
})
const remoteRow = computed(() =>
  entry.value
    ? toShelfRow({
        slug: entry.value.slug ?? entry.value.providerBookId,
        title: entry.value.title,
        authors: entry.value.authors,
        coverUrl: entry.value.coverUrl,
        ownedBookIds: [],
        requests: { ebook: null, audiobook: null },
      })
    : null,
)

function handleRequest() {
  emit('request')
}

function handleOpen() {
  if (entry.value?.slug) window.open(hardcoverBookUrl(entry.value.slug), '_blank', 'noopener,noreferrer')
}

function handleAction(action: SeriesBookAction) {
  if (book.value) emit('action', book.value, action)
}

function handleUpdate(updated: BookCard) {
  emit('update:book', updated)
}
</script>

<template>
  <div class="flex min-w-0 flex-col gap-1.5" :class="book ? '' : 'series-slot-away'">
    <div v-if="entry" class="flex min-h-6 flex-wrap items-center gap-1.5">
      <span v-if="position" class="text-sm font-semibold text-foreground tabular-nums">{{ position }}</span>
      <Badge v-if="owned?.read" variant="secondary"><Check aria-hidden="true" />{{ t('seriesCatalog.list.read') }}</Badge>
      <Badge v-if="owned && owned.otherCopies > 0" variant="outline">{{ t('seriesCatalog.list.copies', { count: owned.otherCopies + 1 }) }}</Badge>
      <Badge v-if="owned?.match === 'unconfirmed'" variant="outline" :title="t('seriesCatalog.list.unconfirmedHint')">
        {{ t('seriesCatalog.list.unconfirmed') }}
      </Badge>
      <Badge v-if="release" variant="outline">{{ release }}</Badge>
      <component
        :is="request.requestId === null ? 'span' : RouterLink"
        v-for="request in requests"
        :key="request.mediaKind"
        :to="request.requestId === null ? undefined : requestDetailRoute(request.requestId)"
        class="inline-flex items-center gap-1"
        data-testid="series-slot-request"
      >
        <component :is="request.mediaKind === 'ebook' ? BookOpen : Headphones" class="size-3.5 text-muted-foreground" aria-hidden="true" />
        <span class="sr-only">{{ t(`bookRequests.mediaKind.${request.mediaKind}`) }}</span>
        <RequestStatusBadge :status="request.status" />
      </component>
    </div>

    <template v-if="book">
      <BookCoverCard v-if="layout === 'grid'" :book="book" :show-label="showLabel" @action="handleAction" @update:book="handleUpdate" />
      <BookListRow v-else :book="book" @action="handleAction" @update:book="handleUpdate" />
    </template>
    <template v-else-if="remoteRow">
      <GoodreadsRemoteCard
        v-if="layout === 'grid'"
        plain
        show-label
        :row="remoteRow"
        :can-request="false"
        :pill-label="pillLabel"
        @open="handleOpen"
      />
      <GoodreadsRemoteRow v-else plain :row="remoteRow" :can-request="false" :pill-label="pillLabel" @open="handleOpen" />
    </template>

    <Button
      v-if="requestable"
      type="button"
      variant="outline"
      size="sm"
      class="w-full"
      :aria-label="t('seriesCatalog.request.one', { title: entry!.title })"
      data-testid="series-slot-ask"
      @click="handleRequest"
    >
      <BookPlus class="size-4" aria-hidden="true" />{{ t('seriesCatalog.request.button') }}
    </Button>
    <p v-else-if="blocked?.reason === 'position'" class="text-xs text-muted-foreground">{{ t('seriesCatalog.request.notYet') }}</p>

    <p v-if="candidates.length > 0" class="text-xs text-muted-foreground">
      {{ t('seriesCatalog.list.checkHint') }}
      <RouterLink
        v-for="candidate in candidates"
        :key="candidate.bookId"
        :to="{ name: 'book-detail', params: { bookId: candidate.bookId } }"
        class="block text-primary underline-offset-2 hover:underline"
        >{{ candidate.title }}</RouterLink
      >
    </p>
  </div>
</template>

<style scoped>
.series-slot-away :deep(.book-cover-surface) {
  opacity: 0.6;
  transition: opacity 150ms ease;
}
.series-slot-away:hover :deep(.book-cover-surface),
.series-slot-away:focus-within :deep(.book-cover-surface) {
  opacity: 1;
}
</style>
