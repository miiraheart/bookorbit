<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { Languages } from '@lucide/vue'
import { WORD_STATUSES, type UpdateWordRequest, type Word, type WordSession, type WordStatus } from '@bookorbit/types'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { wordsApi } from '../api/words.api'
import WordCard from '../components/WordCard.vue'
import WordsExportBar from '../components/WordsExportBar.vue'
import { useWordsI18n } from '../i18n'

type View = 'all' | 'book' | 'lesson'

const { wt, d } = useWordsI18n()
const view = ref<View>('all')
const q = ref('')
const status = ref<WordStatus | ''>('')
const bookId = ref<number | null>(null)
const sessionId = ref<number | null>(null)
const words = ref<Word[]>([])
const total = ref(0)
const sessions = ref<WordSession[]>([])
const books = ref<{ id: number; title: string }[]>([])
const loading = ref(false)
const toDelete = ref<Word | null>(null)
let loadId = 0

async function load() {
  const id = ++loadId
  loading.value = true
  try {
    const res = await wordsApi.list({
      q: q.value || undefined,
      status: status.value || undefined,
      bookId: view.value === 'book' ? (bookId.value ?? undefined) : undefined,
      sessionId: view.value === 'lesson' ? (sessionId.value ?? undefined) : undefined,
      pageSize: 200,
    })
    if (id !== loadId) return
    words.value = res.items
    total.value = res.total
    if (view.value === 'all' && !q.value && !status.value) {
      const seen = new Map<number, string>()
      for (const w of res.items) for (const o of w.occurrences) if (!seen.has(o.bookId)) seen.set(o.bookId, o.bookTitle ?? `#${o.bookId}`)
      books.value = [...seen].map(([bookKey, title]) => ({ id: bookKey, title }))
    }
  } catch {
    toast.error(wt('page.loadFailed'))
  } finally {
    if (id === loadId) loading.value = false
  }
}

async function loadSessions() {
  sessions.value = await wordsApi.sessions().catch(() => [])
}

async function update(word: Word, patch: UpdateWordRequest) {
  const updated = await wordsApi.update(word.id, patch).catch((e: Error) => (toast.error(e.message), null))
  if (updated) words.value = words.value.map((w) => (w.id === word.id ? updated : w))
}

async function confirmDelete() {
  const word = toDelete.value
  toDelete.value = null
  if (!word) return
  await wordsApi.remove(word.id)
  words.value = words.value.filter((w) => w.id !== word.id)
  total.value--
  toast.success(wt('page.deleted'))
}

const scopeId = computed(() => (view.value === 'book' ? (bookId.value ?? undefined) : view.value === 'lesson' ? (sessionId.value ?? undefined) : undefined))
const exportScope = computed(() => (view.value === 'book' ? 'book' : view.value === 'lesson' ? 'session' : 'all') as 'all' | 'book' | 'session')
const canExport = computed(() => view.value === 'all' || scopeId.value !== undefined)
const sheetRoute = computed(() => (view.value === 'lesson' && sessionId.value ? { name: 'words-lesson-sheet', params: { id: sessionId.value } } : null))

let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(q, () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(load, 250)
})
watch([view, status, bookId, sessionId], load)
watch(view, (next) => {
  if (next === 'lesson') void loadSessions()
})
onMounted(load)

const tab = 'h-9 rounded-lg px-3 text-sm font-medium transition-colors'
const control = 'h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground'
</script>

<template>
  <div class="pb-10 pt-2">
    <header class="mb-4">
      <PageTitleRow :title="wt('page.title')" :icon="Languages" />
      <p class="text-sm text-muted-foreground">{{ wt('page.subtitle') }}</p>
    </header>

    <div class="mb-4 flex flex-wrap items-center gap-2">
      <div class="flex gap-1 rounded-lg bg-muted/60 p-1" role="tablist">
        <button
          v-for="v in (['all', 'book', 'lesson'] as const)"
          :key="v"
          type="button"
          role="tab"
          :aria-selected="view === v"
          :class="[tab, view === v ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground']"
          @click="view = v"
        >
          {{ v === 'all' ? wt('page.all') : v === 'book' ? wt('page.byBook') : wt('page.byLesson') }}
        </button>
      </div>
      <select v-if="view === 'book'" v-model.number="bookId" :class="control" :aria-label="wt('page.books')">
        <option :value="null" disabled>{{ wt('page.books') }}</option>
        <option v-for="book in books" :key="book.id" :value="book.id">{{ book.title }}</option>
      </select>
      <select v-if="view === 'lesson'" v-model.number="sessionId" :class="control" :aria-label="wt('page.lessons')">
        <option :value="null" disabled>{{ wt('page.lessons') }}</option>
        <option v-for="s in sessions" :key="s.id" :value="s.id">
          {{ s.title }} · {{ d(new Date(s.startedAt), { day: 'numeric', month: 'short' }) }} · {{ s.endedAt ? wt('page.wordsCount', { count: s.wordCount }) : wt('page.running') }}
        </option>
      </select>
      <input v-model="q" type="search" :class="[control, 'min-w-0 flex-1 sm:max-w-xs']" :placeholder="wt('page.search')" :aria-label="wt('page.search')" />
      <select v-model="status" :class="control" :aria-label="wt('page.statusFilter')">
        <option value="">{{ wt('page.anyStatus') }}</option>
        <option v-for="s in WORD_STATUSES" :key="s" :value="s">{{ wt(`status.${s}`) }}</option>
      </select>
    </div>

    <p v-if="view === 'lesson' && sessions.length === 0" class="mb-4 text-sm text-muted-foreground">{{ wt('page.noLessons') }}</p>

    <WordsExportBar
      v-if="canExport && words.length"
      class="mb-4"
      :scope="exportScope"
      :id="scopeId"
      :word-ids="words.map((w) => w.id)"
      :sheet-route="sheetRoute"
    />

    <p v-if="!loading && words.length === 0" class="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground" data-testid="words-empty">
      {{ q || status || view !== 'all' ? wt('page.emptyFilter') : wt('page.empty') }}
    </p>
    <div class="grid gap-3 lg:grid-cols-2" data-testid="words-list">
      <WordCard v-for="word in words" :key="word.id" :word="word" @update="update(word, $event)" @remove="toDelete = word" />
    </div>

    <ConfirmDialog
      :open="toDelete !== null"
      :title="wt('page.delete')"
      :description="wt('page.deleteConfirm', { word: toDelete?.lemma ?? '' })"
      :confirm-label="wt('page.delete')"
      destructive
      @confirm="confirmDelete"
      @cancel="toDelete = null"
    />
  </div>
</template>
