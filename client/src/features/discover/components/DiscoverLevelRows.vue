<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { GraduationCap } from '@lucide/vue'
import type { BookCard, DiscoverLevelBook, DiscoverLevelRows } from '@bookorbit/types'
import BookCoverCard from '@/features/book/components/BookCoverCard.vue'
import BookQuickView from '@/features/book/components/BookQuickView.vue'
import DeleteBookDialog from '@/features/book/components/DeleteBookDialog.vue'
import { useDeleteBook } from '@/features/book/composables/useDeleteBook'
import AddToCollectionSheet from '@/features/collection/components/AddToCollectionSheet.vue'
import { formatNumber } from '@/i18n/formatters'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import DiscoverScroller from './DiscoverScroller.vue'

/**
 * "French at my level" and "One step up": her own unread books with a measured level, easiest first, each card
 * showing its level and unknown words a page. Before any level is imported, a line says where to import them.
 */
const props = defineProps<{ levels: DiscoverLevelRows }>()

const { t } = useI18n()
const dt = (key: string, params: Record<string, unknown> = {}) => t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)

const deleted = ref(new Set<number>())
const shown = (books: DiscoverLevelBook[]) => books.filter((book) => !deleted.value.has(book.card.id))

const rows = computed(() => [
  {
    key: 'at-level',
    title: dt('levels.atLevel'),
    note: dt('levels.atLevelNote', { min: props.levels.settings.min, max: props.levels.settings.max }),
    books: shown(props.levels.atLevel),
  },
  { key: 'step-up', title: dt('levels.stepUp'), note: dt('levels.stepUpNote'), books: shown(props.levels.stepUp) },
])

const quickViewBookId = ref<number | null>(null)
const quickViewOpen = ref(false)
const collectionBookId = ref<number | null>(null)
const {
  pendingId: deleteBookId,
  deleting,
  editions,
  promptDelete,
  cancelDelete,
  confirmDelete,
} = useDeleteBook((id) => {
  deleted.value = new Set([...deleted.value, id])
})

function handleQuickViewOpen(open: boolean): void {
  quickViewOpen.value = open
}

function handleCollectionOpen(open: boolean): void {
  if (!open) collectionBookId.value = null
}

function handleAction(book: BookCard, action: string): void {
  if (action === 'quick-view') {
    quickViewBookId.value = book.id
    quickViewOpen.value = true
  } else if (action === 'add-to-collection') {
    collectionBookId.value = book.id
  } else if (action === 'delete') {
    promptDelete(book.id, book)
  }
}

function unknownText(book: DiscoverLevelBook): string | null {
  return book.unknownPerPage === null ? null : dt('levels.unknown', { count: formatNumber(book.unknownPerPage, { maximumFractionDigits: 1 }) })
}
</script>

<template>
  <section v-if="levels.empty" class="flex flex-col gap-1" data-testid="discover-levels-empty">
    <h2 class="text-lg leading-tight font-bold tracking-tight sm:text-xl">{{ dt('levels.atLevel') }}</h2>
    <RouterLink
      :to="{ name: 'settings-account-discover' }"
      class="w-fit text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
    >
      {{ dt('levels.emptyHint') }}
    </RouterLink>
  </section>
  <template v-else>
    <section v-for="row in rows" :key="row.key" class="flex flex-col gap-3" :data-testid="`discover-levels-${row.key}`">
      <header>
        <h2 class="flex items-center gap-2 text-lg leading-tight font-bold tracking-tight sm:text-xl">
          <GraduationCap class="size-5 text-primary" aria-hidden="true" />{{ row.title }}
        </h2>
        <p class="mt-0.5 text-xs text-muted-foreground">{{ row.note }}</p>
      </header>
      <p v-if="row.books.length === 0" class="text-sm text-muted-foreground">{{ dt('levels.none') }}</p>
      <DiscoverScroller v-else>
        <li v-for="book in row.books" :key="book.card.id" class="flex w-30 shrink-0 snap-start flex-col gap-1" data-testid="discover-level-book">
          <BookCoverCard :book="book.card" show-label @action="handleAction(book.card, $event)" />
          <span class="flex flex-wrap items-center gap-1 text-[10px] leading-3">
            <span class="rounded-full bg-primary/15 px-1.5 py-0.5 font-semibold text-primary" data-testid="discover-level-cefr">{{ book.cefr }}</span>
            <span v-if="unknownText(book)" class="text-muted-foreground" data-testid="discover-level-unknown">{{ unknownText(book) }}</span>
          </span>
        </li>
      </DiscoverScroller>
    </section>
    <BookQuickView :book-id="quickViewBookId" :open="quickViewOpen" @update:open="handleQuickViewOpen" />
    <AddToCollectionSheet
      :open="collectionBookId !== null"
      :selection-payload="{ bookIds: collectionBookId ? [collectionBookId] : [] }"
      :selected-count="collectionBookId ? 1 : 0"
      @update:open="handleCollectionOpen"
    />
    <DeleteBookDialog :open="deleteBookId !== null" :deleting="deleting" :editions="editions" @confirm="confirmDelete" @cancel="cancelDelete" />
  </template>
</template>
