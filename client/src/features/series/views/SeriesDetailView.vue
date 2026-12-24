<script setup lang="ts">
import { computed, nextTick, onActivated, onMounted, onUnmounted, reactive, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { ChevronLeft } from '@lucide/vue'
import { toast } from 'vue-sonner'

import type { BookCard, SeriesUnitClass } from '@bookorbit/types'
import EntityNotFound from '@/components/EntityNotFound.vue'
import { Skeleton } from '@/components/ui/skeleton'
import { useLibraryQueryParam } from '@/composables/useLibraryQueryParam'
import { usePageTitle } from '@/composables/usePageTitle'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import BookQuickView from '@/features/book/components/BookQuickView.vue'
import DeleteBookDialog from '@/features/book/components/DeleteBookDialog.vue'
import { useBookNavigation } from '@/features/book/composables/useBookNavigation'
import { useDeleteBook } from '@/features/book/composables/useDeleteBook'
import { useScrollRestoreOnActivate } from '@/features/book/composables/useScrollRestoreOnActivate'
import AddToCollectionSheet from '@/features/collection/components/AddToCollectionSheet.vue'
import { useLibraries } from '@/features/library/composables/useLibraries'
import { useLibraryPermissions } from '@/features/library/composables/useLibraryPermissions'
import SeriesCatalogSummaryLine from '../components/SeriesCatalogSummaryLine.vue'
import SeriesDetailHeader from '../components/SeriesDetailHeader.vue'
import SeriesFullList from '../components/SeriesFullList.vue'
import SeriesLeadBookPanel from '../components/SeriesLeadBookPanel.vue'
import SeriesNumberingSheet from '../components/SeriesNumberingSheet.vue'
import SeriesOwnedGrid from '../components/SeriesOwnedGrid.vue'
import SeriesViewTabs from '../components/SeriesViewTabs.vue'
import { useSeriesCatalog } from '../composables/useSeriesCatalog'
import { useSeriesDetail } from '../composables/useSeriesDetail'
import { useSeriesLeadBook } from '../composables/useSeriesLeadBook'
import type { SeriesBookAction, SeriesBookSort, SeriesDetailTab, SortDirection } from '../types/series'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const mainRef = ref<HTMLElement | null>(null)
useScrollRestoreOnActivate(mainRef)
const { setBookContext } = useBookNavigation()
const { libraries, fetchLibraries } = useLibraries()

function parseSeriesId(raw: unknown): number | null {
  const value = typeof raw === 'string' ? Number(raw) : NaN
  return Number.isInteger(value) && value > 0 ? value : null
}

// The shell keeps this view alive per path, so the id is fixed for the instance. Following the shared
// route would reset the list every time the reader leaves and comes back.
const seriesId = shallowRef(parseSeriesId(route.params.seriesId))

const {
  seriesInfo,
  items: books,
  total,
  loading: loadingBooks,
  error: booksError,
  notFound,
  hasMore,
  sort,
  order,
  libraryId,
  unit,
  unitCounts,
  hasUnitTabs,
  load: loadBooks,
} = useSeriesDetail(seriesId)
useLibraryQueryParam(libraryId)

const pageTitle = computed(() => {
  if (seriesInfo.value?.name) return t('series.detail.pageTitleNamed', { name: seriesInfo.value.name })
  return seriesId.value != null ? t('series.detail.pageTitleWithId', { id: seriesId.value }) : t('series.detail.pageTitle')
})
usePageTitle(pageTitle)

const catalog = reactive(useSeriesCatalog(seriesId))
const chosenTab = ref<SeriesDetailTab | null>(null)
const tab = computed<SeriesDetailTab>(() => (catalog.available ? (chosenTab.value ?? 'full') : 'library'))
// The series says whether a full list exists before the list itself is in, so the page never opens on one view and jumps to the other.
const awaitingCatalog = computed(() => seriesInfo.value?.hasCatalog === true && !catalog.settled)

function handleTabSelect(value: SeriesDetailTab) {
  chosenTab.value = value
}

const ownedGrid = ref<InstanceType<typeof SeriesOwnedGrid> | null>(null)
const sentinel = computed(() => ownedGrid.value?.sentinel ?? null)
let observer: IntersectionObserver | null = null
const openingSeriesEditor = ref(false)
const {
  leadBook,
  loadId: leadBookLoadId,
  loading: loadingLeadBook,
  error: leadBookError,
  coverBookIds: leadCoverBookIds,
  load: loadLeadBookPreview,
} = useSeriesLeadBook(seriesId, libraryId)

const { hasPermission } = usePermissions()
const { hasLibraryPermission, hasPermissionInAnyLibrary } = useLibraryPermissions()
function canEditBookMetadata(book: BookCard): boolean {
  return hasLibraryPermission('library_edit_metadata', book.libraryId, 'editor')
}
const canRequest = computed(() => hasPermission('book_request_access'))
const canEditMetadata = computed(() => hasPermissionInAnyLibrary('library_edit_metadata', 'editor'))
const numberingOpen = ref(false)

function handleNumberingReview() {
  numberingOpen.value = true
}

function handleNumberingOpenChange(open: boolean) {
  numberingOpen.value = open
}

function handleNumberingSaved() {
  void loadBooks({ reset: true, keepPreviousData: true })
  void loadLeadBookPreview(true)
  void catalog.reload()
}
const addToCollectionOpen = ref(false)
const addToCollectionBookId = ref<number | null>(null)
const quickViewBookId = ref<number | null>(null)
const quickViewOpen = ref(false)

const {
  pendingId: deleteBookId,
  deleting: deletingBook,
  editions: deleteEditions,
  promptDelete,
  cancelDelete,
  confirmDelete,
} = useDeleteBook((id) => {
  books.value = books.value.filter((b) => b.id !== id)
  void catalog.reload()
})

function handleBookAction(book: BookCard, action: SeriesBookAction) {
  if (action === 'quick-view') {
    addToCollectionOpen.value = false
    addToCollectionBookId.value = null
    quickViewBookId.value = book.id
    quickViewOpen.value = true
    return
  }

  if (action === 'add-to-collection') {
    addToCollectionBookId.value = book.id
    addToCollectionOpen.value = true
    return
  }

  if (action === 'delete') {
    promptDelete(book.id, book)
    return
  }
}

function handleAddToCollectionOpenChange(open: boolean) {
  addToCollectionOpen.value = open
  if (!open) addToCollectionBookId.value = null
}

function handleBookUpdate(updated: BookCard) {
  const idx = books.value.findIndex((b) => b.id === updated.id)
  if (idx !== -1) books.value = books.value.map((b, i) => (i === idx ? updated : b))
  catalog.updateBook(updated)
}

function goBack() {
  if (window.history.length > 1 && route.query.from) {
    void router.push(route.query.from as string)
    return
  }
  void router.push({ name: 'series' })
}

function handleLibraryChange(value: number | null) {
  libraryId.value = value
}

function handleBookSort(field: SeriesBookSort, dir: SortDirection) {
  sort.value = field
  order.value = dir
}

function handleUnitSelect(value: SeriesUnitClass | null) {
  unit.value = value
}

async function editSeriesMetadata() {
  if (!canEditMetadata.value || openingSeriesEditor.value || loadingBooks.value) return

  if (books.value.length === 0) {
    toast.error(t('series.detail.noBooksToEdit'))
    return
  }

  openingSeriesEditor.value = true
  try {
    while (hasMore.value) {
      const beforeCount = books.value.length
      await loadBooks()
      if (booksError.value || books.value.length === beforeCount) break
    }

    if (booksError.value || hasMore.value) {
      toast.error(booksError.value ?? t('series.detail.loadFullSeriesError'))
      return
    }

    const ids = books.value.filter(canEditBookMetadata).map((book) => book.id)
    if (ids.length === 0) {
      toast.error(t('series.detail.noBooksToEdit'))
      return
    }

    setBookContext(ids, ids.length)
    await router.push({ name: 'book-detail', params: { bookId: ids[0] }, query: { tab: 'edit' } })
  } finally {
    openingSeriesEditor.value = false
  }
}

onMounted(async () => {
  void catalog.load()
  await fetchLibraries()
  await loadBooks({ reset: true })

  observer = new IntersectionObserver(
    (entries) => {
      if (entries[0]?.isIntersecting && !loadingBooks.value) {
        void loadBooks()
      }
    },
    { rootMargin: '280px' },
  )

  await nextTick()
  if (sentinel.value) observer.observe(sentinel.value)
})

// Kept alive behind the book page: a copy filed or read there shows on the way back.
onActivated(() => {
  if (catalog.settled) void catalog.reload()
})

onUnmounted(() => {
  observer?.disconnect()
})

// Anything that remounts the books section replaces the sentinel, and the observer has to follow it.
watch(
  sentinel,
  (element, previous) => {
    if (!observer) return
    if (previous) observer.unobserve(previous)
    if (element) observer.observe(element)
  },
  { flush: 'post' },
)

watch(
  [books, total],
  ([newBooks, newTotal]) => {
    if (seriesId.value === null) return
    setBookContext(
      newBooks.map((book) => book.id),
      newTotal,
    )
  },
  { immediate: true },
)

watch([sort, order, libraryId, unit], () => {
  void loadBooks({ reset: true, keepPreviousData: true })
})

watch(
  loadingBooks,
  (isLoading) => {
    if (!isLoading && sentinel.value) {
      if (sentinel.value.getBoundingClientRect().top < window.innerHeight + 250) {
        void loadBooks()
      }
    }
  },
  { flush: 'post' },
)

defineOptions({ name: 'SeriesDetailView' })
</script>

<template>
  <div class="flex h-full flex-col">
    <main ref="mainRef" class="flex-1 min-h-0 overflow-y-auto py-2">
      <div class="mb-3 flex min-h-11 items-center px-1">
        <button
          class="inline-flex h-8 items-center gap-1 rounded-md border border-input px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          @click="goBack"
        >
          <ChevronLeft :size="14" />
          {{ t('common.back') }}
        </button>
      </div>

      <div v-if="notFound">
        <EntityNotFound :entity="t('series.detail.entityName')" />
      </div>

      <template v-else>
        <div v-if="booksError" class="mb-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {{ booksError }}
        </div>

        <!-- Series header -->
        <SeriesDetailHeader
          v-if="seriesInfo"
          :series="seriesInfo"
          :unit-counts="unitCounts"
          :cover-book-ids="leadCoverBookIds"
          :can-edit="canEditMetadata"
          :has-books="books.length > 0"
          :loading="loadingBooks"
          :opening-editor="openingSeriesEditor"
          @edit="editSeriesMetadata"
          @review="handleNumberingReview"
        >
          <SeriesLeadBookPanel :book="leadBook" :load-id="leadBookLoadId" :loading="loadingLeadBook" :error="leadBookError" />
        </SeriesDetailHeader>

        <!-- Loading state -->
        <div v-if="loadingBooks && !seriesInfo" class="mb-4 rounded-lg border border-border/70 bg-card/60 p-4 text-sm text-muted-foreground">
          {{ t('series.detail.loadingSeries') }}
        </div>

        <!-- Books section -->
        <div v-if="seriesInfo && catalog.settled" class="mb-3 flex flex-col gap-2 px-1 md:flex-row md:items-center md:justify-between">
          <SeriesCatalogSummaryLine :summary="catalog.summary" :failed="catalog.failed" :can-pick="canEditMetadata" @retry="catalog.reload" />
          <SeriesViewTabs v-if="catalog.available" :tab="tab" @select="handleTabSelect" />
        </div>
        <Skeleton v-if="awaitingCatalog" class="h-64 w-full" data-testid="series-catalog-loading" />
        <SeriesFullList
          v-else-if="seriesInfo && tab === 'full'"
          :slots="catalog.slots"
          :loading="catalog.loading"
          :has-more="catalog.hasMore"
          :hidden="catalog.summary?.hidden ?? 0"
          :all="catalog.all"
          :series-name="seriesInfo.name"
          :can-request="canRequest"
          :load-rest="catalog.loadRest"
          :refreshing="catalog.refreshing"
          @changed="catalog.reload"
          @load-more="catalog.loadMore"
          @show-all="catalog.showAll"
          @action="handleBookAction"
          @update:book="handleBookUpdate"
        />
        <SeriesOwnedGrid
          v-else-if="seriesInfo"
          ref="ownedGrid"
          :books="books"
          :total="total"
          :loading="loadingBooks"
          :has-more="hasMore"
          :sort="sort"
          :order="order"
          :library-id="libraryId"
          :libraries="libraries"
          :unit="unit"
          :unit-counts="unitCounts"
          :has-unit-tabs="hasUnitTabs"
          @sort-change="handleBookSort"
          @library-change="handleLibraryChange"
          @unit-change="handleUnitSelect"
          @action="handleBookAction"
          @update:book="handleBookUpdate"
        />
      </template>
    </main>

    <SeriesNumberingSheet
      v-if="seriesId !== null && seriesInfo"
      :open="numberingOpen"
      :series-id="seriesId"
      :series-name="seriesInfo.name"
      @update:open="handleNumberingOpenChange"
      @saved="handleNumberingSaved"
    />

    <AddToCollectionSheet
      :open="addToCollectionOpen"
      :selection-payload="{ bookIds: addToCollectionBookId ? [addToCollectionBookId] : [] }"
      :selected-count="addToCollectionBookId ? 1 : 0"
      @update:open="handleAddToCollectionOpenChange"
    />

    <BookQuickView
      :book-id="quickViewBookId"
      :open="quickViewOpen"
      @update:open="quickViewOpen = $event"
      @action="quickViewBookId !== null && handleBookAction({ id: quickViewBookId } as BookCard, $event)"
    />

    <DeleteBookDialog
      :open="deleteBookId !== null"
      :deleting="deletingBook"
      :editions="deleteEditions"
      @confirm="confirmDelete"
      @cancel="cancelDelete"
    />
  </div>
</template>
