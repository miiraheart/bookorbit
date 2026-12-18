<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ListOrdered } from '@lucide/vue'
import type { BookCard, BooksPage } from '@bookorbit/types'
import { api } from '@/lib/api'
import { useDraggableList } from '../composables/useDraggableList'
import { useRefreshOnBookChanges } from '@/features/book/composables/useRefreshOnBookChanges'
import NextUpRow from '../components/NextUpRow.vue'
import { useNextUp } from '../composables/useNextUp'
import { orderQueueCards } from '../lib/order-queue-cards'

const PAGE_SIZE = 100
const MAX_PAGES = 5

const { t } = useI18n()
const nextUp = useNextUp()

const cards = ref<BookCard[]>([])
const loading = ref(true)
const failed = ref(false)

const { dragOverIndex, onDragStart, onDragOver, onDrop, onDragEnd, moveUp, moveDown } = useDraggableList(cards)

const collectionId = computed(() => nextUp.state.value.collectionId)
const hiddenCount = computed(() => Math.max(0, nextUp.state.value.bookIds.length - cards.value.length))

async function fetchCollectionCards(id: number): Promise<BookCard[]> {
  const collected: BookCard[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await api(`/api/v1/collections/${id}/books?page=${page}&size=${PAGE_SIZE}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const body: BooksPage = await res.json()
    collected.push(...body.items)
    if (collected.length >= body.total || body.items.length < PAGE_SIZE) break
  }
  return collected
}

async function readQueue() {
  await nextUp.refresh()
  const id = collectionId.value
  cards.value = id === null ? [] : orderQueueCards(await fetchCollectionCards(id), nextUp.state.value.bookIds)
}

async function load() {
  loading.value = true
  failed.value = false
  try {
    await readQueue()
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}

async function reloadQuietly() {
  try {
    await readQueue()
  } catch {
    // The list on screen stays until the next change or visit.
  }
}

onMounted(load)
useRefreshOnBookChanges(reloadQuietly, false)

watch(
  () => nextUp.state.value.bookIds,
  (bookIds) => {
    if (loading.value) return
    const kept = new Set(bookIds)
    if (cards.value.some((card) => !kept.has(card.id))) cards.value = cards.value.filter((card) => kept.has(card.id))
  },
)

async function persistOrder(previous: BookCard[]) {
  if (!(await nextUp.reorder(cards.value.map((card) => card.id)))) cards.value = previous
}

function handleDrop(index: number) {
  const previous = cards.value
  onDrop(index)
  if (cards.value !== previous) void persistOrder(previous)
}

function handleMoveUp(index: number) {
  const previous = cards.value
  moveUp(index)
  if (cards.value !== previous) void persistOrder(previous)
}

function handleMoveDown(index: number) {
  const previous = cards.value
  moveDown(index)
  if (cards.value !== previous) void persistOrder(previous)
}

function handleRemove(bookId: number) {
  void nextUp.remove([bookId])
}
</script>

<template>
  <div class="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
    <div class="mb-5 flex flex-wrap items-end justify-between gap-2">
      <div>
        <h1 class="flex items-center gap-2 text-xl font-semibold text-foreground">
          <ListOrdered class="size-5 text-primary" />
          {{ t('titles.nextUp') }}
        </h1>
        <p class="mt-1 text-sm text-muted-foreground">{{ t('book.nextUpPage.subtitle') }}</p>
      </div>
      <RouterLink
        v-if="collectionId !== null"
        :to="{ name: 'collection', params: { id: collectionId } }"
        class="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        {{ t('book.nextUpPage.openCollection') }}
      </RouterLink>
    </div>

    <div v-if="loading" class="space-y-2" aria-busy="true">
      <div v-for="n in 3" :key="n" class="h-20 animate-pulse rounded-lg bg-muted" />
    </div>

    <p v-else-if="failed" class="rounded-lg border border-destructive/40 p-4 text-sm text-destructive">{{ t('book.nextUpPage.loadFailed') }}</p>

    <div
      v-else-if="cards.length === 0"
      class="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center"
      data-testid="next-up-empty"
    >
      <ListOrdered class="size-6 text-muted-foreground" />
      <p class="text-sm font-medium text-foreground">{{ t('book.nextUpPage.empty') }}</p>
      <p class="text-sm text-muted-foreground">{{ t('book.nextUpPage.emptyHint') }}</p>
    </div>

    <ol v-else class="space-y-2">
      <li
        v-for="(book, index) in cards"
        :key="book.id"
        draggable="true"
        @dragstart="onDragStart(index)"
        @dragover="onDragOver($event, index)"
        @drop="handleDrop(index)"
        @dragend="onDragEnd"
      >
        <NextUpRow
          :book="book"
          :index="index"
          :count="cards.length"
          :drag-over="dragOverIndex === index"
          @move-up="handleMoveUp(index)"
          @move-down="handleMoveDown(index)"
          @remove="handleRemove(book.id)"
        />
      </li>
    </ol>

    <p v-if="!loading && hiddenCount > 0" class="mt-3 text-xs text-muted-foreground">{{ t('book.nextUpPage.hidden', { count: hiddenCount }) }}</p>
  </div>
</template>
