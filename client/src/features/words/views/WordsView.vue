<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { toast } from 'vue-sonner'
import { WORD_STATUSES, type UpdateWordRequest, type Word, type WordBook, type WordSession, type WordStatus } from '@bookorbit/types'
import BrowseHeader from '@/components/browse-header/BrowseHeader.vue'
import BrowseInlineGroup from '@/components/browse-header/BrowseInlineGroup.vue'
import BrowseSearchField from '@/components/browse-header/BrowseSearchField.vue'
import { barDivider, segmentItem, segmentTrack } from '@/components/browse-header/browse-header'
import EmptyState from '@/components/EmptyState.vue'
import LoadErrorPanel from '@/components/LoadErrorPanel.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatNumber } from '@/i18n/formatters'
import { wordsApi } from '../api/words.api'
import WordCard from '../components/WordCard.vue'
import WordsExportBar from '../components/WordsExportBar.vue'
import { useWordsI18n } from '../i18n'

type View = 'all' | 'book' | 'lesson'
const VIEWS: readonly View[] = ['all', 'book', 'lesson']
const PAGE_SIZE = 50

const { wt, d } = useWordsI18n()
const mainRef = ref<HTMLElement | null>(null)
const view = ref<View>('all')
const q = ref('')
const status = ref<WordStatus | null>(null)
const bookId = ref<number | null>(null)
const sessionId = ref<number | null>(null)
const words = ref<Word[]>([])
const total = ref(0)
const page = ref(1)
const books = ref<WordBook[]>([])
const sessions = ref<WordSession[]>([])
const loading = ref(false)
const loadingMore = ref(false)
const failed = ref(false)
const toDelete = ref<Word | null>(null)
let loadId = 0

const viewLabels = computed<Record<View, string>>(() => ({ all: wt('page.all'), book: wt('page.byBook'), lesson: wt('page.byLesson') }))
const scopeId = computed(() =>
  view.value === 'book' ? (bookId.value ?? undefined) : view.value === 'lesson' ? (sessionId.value ?? undefined) : undefined,
)
/** A book or lesson view lists nothing until one is chosen. */
const waitingForChoice = computed(() => view.value !== 'all' && scopeId.value === undefined)
const exportScope = computed(() => (view.value === 'book' ? 'book' : view.value === 'lesson' ? 'session' : 'all') as 'all' | 'book' | 'session')
const sheetRoute = computed<RouteLocationRaw | null>(() =>
  view.value === 'lesson' && sessionId.value ? { name: 'words-lesson-sheet', params: { id: sessionId.value } } : null,
)
const filtered = computed(() => q.value.trim() !== '' || status.value !== null || view.value !== 'all')
const hasMore = computed(() => words.value.length < total.value)
const bookLabel = computed(() => {
  const book = books.value.find((b) => b.bookId === bookId.value)
  return book ? (book.title ?? wt('page.unknownBook')) : null
})
const lessonLabel = computed(() => sessions.value.find((s) => s.id === sessionId.value)?.title ?? null)

async function load(more = false) {
  if (waitingForChoice.value) {
    // A request still on its way for the previous view must not fill this one.
    loadId++
    loading.value = false
    failed.value = false
    words.value = []
    total.value = 0
    return
  }
  const id = ++loadId
  const nextPage = more ? page.value + 1 : 1
  if (more) loadingMore.value = true
  else loading.value = true
  failed.value = false
  try {
    const res = await wordsApi.list({
      q: q.value.trim() || undefined,
      status: status.value ?? undefined,
      bookId: view.value === 'book' ? (bookId.value ?? undefined) : undefined,
      sessionId: view.value === 'lesson' ? (sessionId.value ?? undefined) : undefined,
      page: nextPage,
      pageSize: PAGE_SIZE,
    })
    if (id !== loadId) return
    words.value = more ? [...words.value, ...res.items] : res.items
    total.value = res.total
    page.value = nextPage
  } catch {
    if (id === loadId) failed.value = true
  } finally {
    if (id === loadId) {
      loading.value = false
      loadingMore.value = false
    }
  }
}

async function loadChoices() {
  try {
    if (view.value === 'book' && books.value.length === 0) books.value = await wordsApi.books()
    if (view.value === 'lesson' && sessions.value.length === 0) sessions.value = await wordsApi.sessions()
  } catch {
    toast.error(wt('page.loadFailed'))
  }
}

let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(q, () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => void load(), 250)
})
watch([view, status, bookId, sessionId], () => void load())
watch(view, () => void loadChoices())
onMounted(() => void load())

function handleSearch(value: string) {
  q.value = value
}

function handleClearSearch() {
  q.value = ''
}

function handleView(next: View) {
  view.value = next
}

function handleAnyStatus() {
  status.value = null
}

function handleStatus(next: WordStatus | null) {
  status.value = next
}

function handleBook(next: number) {
  bookId.value = next
}

function handleLesson(next: number) {
  sessionId.value = next
}

function handleMore() {
  void load(true)
}

function handleRetry() {
  void load()
}

async function handleUpdate(word: Word, patch: UpdateWordRequest) {
  try {
    const updated = await wordsApi.update(word.id, patch)
    words.value = words.value.map((w) => (w.id === word.id ? updated : w))
  } catch {
    toast.error(wt('page.updateFailed'))
  }
}

function handleAskDelete(word: Word) {
  toDelete.value = word
}

function handleCancelDelete() {
  toDelete.value = null
}

async function handleConfirmDelete() {
  const word = toDelete.value
  toDelete.value = null
  if (!word) return
  try {
    await wordsApi.remove(word.id)
    words.value = words.value.filter((w) => w.id !== word.id)
    total.value = Math.max(0, total.value - 1)
    toast.success(wt('page.deleted'))
  } catch {
    toast.error(wt('page.deleteFailed'))
  }
}

function lessonLine(session: WordSession): string {
  const when = d(new Date(session.startedAt), { day: 'numeric', month: 'short' })
  return `${when} · ${session.endedAt ? wt('page.wordsCount', { count: session.wordCount }) : wt('page.running')}`
}
</script>

<template>
  <section class="flex h-full flex-col">
    <BrowseHeader :eyebrow="wt('page.eyebrow')" :title="wt('page.title')" icon="Languages" fallback-icon="Languages" :scroll-container="mainRef">
      <template #facts>
        <span class="truncate" data-testid="words-count">{{ wt('page.count', { count: total }) }}</span>
      </template>

      <template #bar>
        <BrowseSearchField
          :model-value="q"
          :placeholder="wt('page.search')"
          :active="q.trim().length > 0"
          @update:model-value="handleSearch"
          @clear="handleClearSearch"
        />
        <span :class="barDivider" aria-hidden="true" />
        <BrowseInlineGroup :label="wt('page.view')" :value="view === 'all' ? null : viewLabels[view]" :active="view !== 'all'">
          <div :class="segmentTrack" role="tablist" :aria-label="wt('page.view')">
            <button
              v-for="v in VIEWS"
              :key="v"
              type="button"
              role="tab"
              :class="segmentItem"
              :aria-selected="view === v"
              :data-testid="`words-view-${v}`"
              @click="handleView(v)"
            >
              {{ viewLabels[v] }}
            </button>
          </div>
        </BrowseInlineGroup>
        <BrowseInlineGroup v-if="view === 'book'" :label="wt('page.chooseBook')" :value="bookLabel" :active="bookId !== null">
          <div class="flex max-h-72 flex-col gap-0.5 overflow-y-auto" data-testid="words-books">
            <button
              v-for="book in books"
              :key="book.bookId"
              type="button"
              :class="segmentItem"
              :aria-pressed="bookId === book.bookId"
              class="justify-between"
              @click="handleBook(book.bookId)"
            >
              <span class="truncate">{{ book.title ?? wt('page.unknownBook') }}</span>
              <span class="tabular-nums text-muted-foreground">{{ formatNumber(book.wordCount) }}</span>
            </button>
          </div>
        </BrowseInlineGroup>
        <BrowseInlineGroup v-if="view === 'lesson'" :label="wt('page.chooseLesson')" :value="lessonLabel" :active="sessionId !== null">
          <p v-if="sessions.length === 0" class="max-w-64 text-sm text-muted-foreground">{{ wt('page.noLessons') }}</p>
          <div v-else class="flex max-h-72 flex-col gap-0.5 overflow-y-auto" data-testid="words-lessons">
            <button
              v-for="session in sessions"
              :key="session.id"
              type="button"
              :class="segmentItem"
              :aria-pressed="sessionId === session.id"
              class="justify-between"
              @click="handleLesson(session.id)"
            >
              <span class="truncate">{{ session.title }}</span>
              <span class="text-muted-foreground">{{ lessonLine(session) }}</span>
            </button>
          </div>
        </BrowseInlineGroup>
        <BrowseInlineGroup :label="wt('page.statusFilter')" :value="status === null ? null : wt(`status.${status}`)" :active="status !== null">
          <div :class="segmentTrack" role="tablist" :aria-label="wt('page.statusFilter')">
            <button type="button" role="tab" :class="segmentItem" :aria-selected="status === null" @click="handleAnyStatus">
              {{ wt('page.anyStatus') }}
            </button>
            <button
              v-for="s in WORD_STATUSES"
              :key="s"
              type="button"
              role="tab"
              :class="segmentItem"
              :aria-selected="status === s"
              @click="handleStatus(s)"
            >
              {{ wt(`status.${s}`) }}
            </button>
          </div>
        </BrowseInlineGroup>
      </template>
    </BrowseHeader>

    <main ref="mainRef" class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pb-10 pe-2" data-testid="words-page">
      <WordsExportBar v-if="!waitingForChoice && words.length > 0" class="mb-4" :scope="exportScope" :id="scopeId" :sheet-route="sheetRoute" />

      <LoadErrorPanel v-if="failed" :message="wt('page.loadFailed')" @retry="handleRetry" />
      <div v-else-if="loading && words.length === 0" class="grid gap-3 lg:grid-cols-2" aria-hidden="true">
        <Skeleton v-for="n in 6" :key="n" class="h-36 w-full rounded-xl" />
      </div>
      <EmptyState
        v-else-if="waitingForChoice"
        icon="Languages"
        :title="view === 'book' ? wt('page.chooseBook') : wt('page.chooseLesson')"
        :hint="view === 'lesson' && sessions.length === 0 ? wt('page.noLessons') : undefined"
        data-testid="words-choose"
      />
      <EmptyState
        v-else-if="words.length === 0"
        icon="Languages"
        :title="filtered ? wt('page.emptyFilter') : wt('page.empty')"
        :hint="filtered ? wt('page.emptyFilterHint') : wt('page.emptyHint')"
        data-testid="words-empty"
      />
      <template v-else>
        <div class="grid gap-3 lg:grid-cols-2" data-testid="words-list">
          <WordCard v-for="word in words" :key="word.id" :word="word" @update="handleUpdate(word, $event)" @remove="handleAskDelete(word)" />
        </div>
        <div v-if="hasMore" class="mt-4 flex justify-center">
          <Button variant="outline" :disabled="loadingMore" data-testid="words-more" @click="handleMore">{{ wt('page.showMore') }}</Button>
        </div>
      </template>
    </main>

    <ConfirmDialog
      v-if="toDelete !== null"
      :open="toDelete !== null"
      :title="wt('page.delete')"
      :description="wt('page.deleteConfirm', { word: toDelete.lemma })"
      :confirm-label="wt('page.delete')"
      destructive
      @confirm="handleConfirmDelete"
      @cancel="handleCancelDelete"
    />
  </section>
</template>
